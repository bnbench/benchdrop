//! What the server keeps for Benchdrop addresses: each address's public lock, and the sealed drops waiting for
//! it. Both are plain files under one folder. None of it is secret and none of it can open a drop: a lock only
//! seals, and a sealed drop opens only with keys that never leave its owner's browser. No IP address and nothing
//! about the sender is written; the only time kept is the file system's own note of when a file last changed.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use benchdrop_core::sealed::{LOCK_BYTES, MAX_SEALED, MIN_SEALED, address_id, is_address_id, token_hash};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::fs;
use tokio::sync::Mutex;

/// Sealed drops one address can have waiting. A full inbox refuses more, so junk can never push a real drop out.
pub const INBOX: usize = 200;
/// Addresses this server will keep. Far more than it should ever see: it only stops a flood from filling the disk.
const ADDRESSES: usize = 200_000;

pub struct Store {
    dir: PathBuf,
    /// Held across every read-then-write, so two requests never lose each other's change.
    writing: Mutex<()>,
    addresses: AtomicUsize,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex32(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 || !s.is_ascii() {
        return None;
    }
    let mut out = [0; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// The name a sealed drop is listed and forgotten by: the start of its SHA-256.
fn name(sealed: &str) -> String {
    hex(&token_hash(sealed.as_bytes())[..12])
}

impl Store {
    pub async fn open(dir: PathBuf) -> std::io::Result<Store> {
        fs::create_dir_all(dir.join("addresses")).await?;
        fs::create_dir_all(dir.join("sealed")).await?;
        let mut count = 0;
        let mut entries = fs::read_dir(dir.join("addresses")).await?;
        while entries.next_entry().await?.is_some() {
            count += 1;
        }
        Ok(Store { dir, writing: Mutex::default(), addresses: AtomicUsize::new(count) })
    }

    /// `id` is checked by every caller first: Base58 letters and digits only, so it is safe in a path.
    fn file(&self, folder: &str, id: &str) -> PathBuf {
        self.dir.join(folder).join(format!("{id}.json"))
    }

    async fn read(path: &Path) -> Option<Value> {
        serde_json::from_slice(&fs::read(path).await.ok()?).ok()
    }

    /// The whole file or none of it: written beside the old one, then moved over it.
    async fn write(path: &Path, value: &Value) -> Result<(), &'static str> {
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, value.to_string()).await.map_err(|_| "UNAVAILABLE")?;
        fs::rename(&tmp, path).await.map_err(|_| "UNAVAILABLE")
    }

    /// Keeps a lock and its read hash under the address both of them hash to. Asking twice changes nothing.
    pub async fn add(&self, lock: &str, read: &str) -> Result<String, &'static str> {
        let bytes = URL_SAFE_NO_PAD.decode(lock).ok().filter(|b| b.len() == LOCK_BYTES).ok_or("BAD_LOCK")?;
        let hash = unhex32(read).ok_or("BAD_READ")?;
        let id = address_id(&bytes, &hash).map_err(|_| "BAD_LOCK")?;
        let path = self.file("addresses", &id);
        let _held = self.writing.lock().await;
        if fs::try_exists(&path).await.unwrap_or(false) {
            return Ok(id);
        }
        if self.addresses.load(Ordering::Relaxed) >= ADDRESSES {
            return Err("FULL");
        }
        Self::write(&path, &json!({ "lock": lock, "read": hex(&hash) })).await?;
        self.addresses.fetch_add(1, Ordering::Relaxed);
        Ok(id)
    }

    /// An address's lock and read hash, for a sender's browser to check and seal under.
    pub async fn find(&self, id: &str) -> Result<Value, &'static str> {
        if !is_address_id(id) {
            return Err("BAD_ID");
        }
        Self::read(&self.file("addresses", id)).await.ok_or("NO_ADDRESS")
    }

    async fn inbox(&self, id: &str) -> Vec<String> {
        let list = Self::read(&self.file("sealed", id)).await;
        list.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
    }

    /// Adds a sealed drop to an address's inbox. Anyone may: that is what an address is for.
    pub async fn leave(&self, id: &str, sealed: &str) -> Result<(), &'static str> {
        self.find(id).await?;
        let size = URL_SAFE_NO_PAD.decode(sealed).map_err(|_| "BAD_SEALED")?.len();
        if !(MIN_SEALED..=MAX_SEALED).contains(&size) {
            return Err("BAD_SEALED");
        }
        let _held = self.writing.lock().await;
        let mut list = self.inbox(id).await;
        if list.iter().any(|s| s == sealed) {
            return Ok(());
        }
        if list.len() >= INBOX {
            return Err("INBOX_FULL");
        }
        list.push(sealed.to_owned());
        Self::write(&self.file("sealed", id), &json!(list)).await
    }

    /// Whether `token` is the one this address was made with.
    async fn owns(&self, id: &str, token: &str) -> Result<(), &'static str> {
        let address = self.find(id).await?;
        let given = unhex32(token).map(|t| hex(&token_hash(&t)));
        if given.as_deref() == address["read"].as_str() { Ok(()) } else { Err("BAD_TOKEN") }
    }

    /// The sealed drops waiting for an address, oldest first, for the holder of its token.
    pub async fn list(&self, id: &str, token: &str) -> Result<Value, &'static str> {
        self.owns(id, token).await?;
        let list = self.inbox(id).await;
        Ok(json!({ "sealed": list.iter().map(|s| json!({ "name": name(s), "sealed": s })).collect::<Vec<_>>() }))
    }

    /// Removes sealed drops, by the names [`Store::list`] gave them, for the holder of the address's token.
    pub async fn forget(&self, id: &str, token: &str, names: &[&str]) -> Result<(), &'static str> {
        self.owns(id, token).await?;
        let _held = self.writing.lock().await;
        let list = self.inbox(id).await;
        let kept: Vec<&String> = list.iter().filter(|s| !names.contains(&name(s).as_str())).collect();
        if kept.len() == list.len() {
            return Ok(());
        }
        Self::write(&self.file("sealed", id), &json!(kept)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use benchdrop_core::sealed::{Receiver, seal};

    fn somebody(n: u8) -> (Receiver, String, String, String) {
        let r = Receiver::from_seed(&[n; 32]).unwrap();
        let (lock, read, token) = (URL_SAFE_NO_PAD.encode(r.lock()), hex(&r.read()), hex(&r.token()));
        (r, lock, read, token)
    }

    async fn fresh(test: &str) -> Store {
        let dir = std::env::temp_dir().join(format!("benchdrop-store-{test}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Store::open(dir).await.unwrap()
    }

    fn sealed_for(r: &Receiver, text: &str) -> String {
        URL_SAFE_NO_PAD.encode(seal(&r.id().unwrap(), &r.lock(), &r.read(), text.as_bytes()).unwrap())
    }

    #[tokio::test]
    async fn keeps_an_address_under_the_name_its_lock_hashes_to() {
        let store = fresh("address").await;
        let (ana, lock, read, _) = somebody(1);
        let id = store.add(&lock, &read).await.unwrap();
        assert_eq!(id, ana.id().unwrap());
        assert_eq!(store.add(&lock, &read).await.unwrap(), id);
        assert_eq!(store.addresses.load(Ordering::Relaxed), 1);
        assert_eq!(store.find(&id).await.unwrap(), json!({ "lock": lock, "read": read }));
        let (ben, ..) = somebody(2);
        assert_eq!(store.find(&ben.id().unwrap()).await, Err("NO_ADDRESS"));
        for bad in ["", "../addresses/x", "..", &format!("{id}/"), &format!("{id}0")] {
            assert_eq!(store.find(bad).await, Err("BAD_ID"), "{bad}");
        }
        assert_eq!(store.add(&lock[1..], &read).await, Err("BAD_LOCK"));
        assert_eq!(store.add(&lock, "zz").await, Err("BAD_READ"));
        // Counted again from the files when the server starts.
        assert_eq!(Store::open(store.dir.clone()).await.unwrap().addresses.load(Ordering::Relaxed), 1);
    }

    #[tokio::test]
    async fn only_the_token_reads_and_tidies_an_inbox() {
        let store = fresh("inbox").await;
        let (ana, lock, read, token) = somebody(3);
        let (_, _, _, wrong) = somebody(4);
        let id = store.add(&lock, &read).await.unwrap();
        let (one, two) = (sealed_for(&ana, "1.BTC.one"), sealed_for(&ana, "1.BTC.two"));
        store.leave(&id, &one).await.unwrap();
        store.leave(&id, &one).await.unwrap();
        store.leave(&id, &two).await.unwrap();
        assert_eq!(store.list(&id, &wrong).await, Err("BAD_TOKEN"));
        assert_eq!(store.list(&id, "").await, Err("BAD_TOKEN"));
        assert_eq!(store.forget(&id, &wrong, &[&name(&one)]).await, Err("BAD_TOKEN"));
        let listed = store.list(&id, &token).await.unwrap();
        let listed = listed["sealed"].as_array().unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0], json!({ "name": name(&one), "sealed": one }));
        store.forget(&id, &token, &[&name(&one), "not-there"]).await.unwrap();
        assert_eq!(store.list(&id, &token).await.unwrap()["sealed"], json!([{ "name": name(&two), "sealed": two }]));
    }

    #[tokio::test]
    async fn refuses_junk_strangers_and_a_full_inbox() {
        let store = fresh("limits").await;
        let (ana, lock, read, token) = somebody(5);
        let (ben, ..) = somebody(6);
        let id = store.add(&lock, &read).await.unwrap();
        assert_eq!(store.leave(&ben.id().unwrap(), &sealed_for(&ben, "x")).await, Err("NO_ADDRESS"));
        assert_eq!(store.leave(&id, "not base64!").await, Err("BAD_SEALED"));
        assert_eq!(store.leave(&id, &URL_SAFE_NO_PAD.encode([1; 100])).await, Err("BAD_SEALED"));
        assert_eq!(store.leave(&id, &URL_SAFE_NO_PAD.encode(vec![1; MAX_SEALED + 1])).await, Err("BAD_SEALED"));
        for i in 0..INBOX {
            store.leave(&id, &sealed_for(&ana, &format!("drop {i}"))).await.unwrap();
        }
        let last = sealed_for(&ana, "one too many");
        assert_eq!(store.leave(&id, &last).await, Err("INBOX_FULL"));
        let first = store.list(&id, &token).await.unwrap()["sealed"][0]["name"].as_str().unwrap().to_owned();
        store.forget(&id, &token, &[&first]).await.unwrap();
        store.leave(&id, &last).await.unwrap();
    }
}
