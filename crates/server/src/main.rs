//! Benchdrop's server: the page (Next.js's static export in `out/`) and a small API in front of NEAR Intents. It
//! is the only code that holds the partner key. Nothing here logs a request: a log line could tie the two sides of
//! a drop together. The one thing it keeps is in [`store`]: the public locks of Benchdrop addresses and the sealed
//! drops waiting for them, none of which it can open.

mod store;

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, Uri, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use benchdrop_core::address::{address_ok, is_evm_address};
use benchdrop_core::near::{Asset, NearIntents};
use benchdrop_core::{Error, http};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::future::Future;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tower::ServiceExt;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::services::ServeDir;
use tower_http::set_header::SetResponseHeaderLayer;

/// The hosts the page may talk to. Drop links are keys: the page never tells another site where it was.
const CONNECT: [&str; 6] = [
    "'self'",
    "https://1click.chaindefuser.com",
    "https://free.rpc.fastnear.com",
    "https://rpc.mainnet.near.org",
    "https://bsc-dataseed.bnbchain.org",
    "https://bsc-rpc.publicnode.com",
];
/// Other pages that may use the NEAR routes: BNBench's Satoshi Launch pays for a launch from a private balance.
const PARTNERS: [&str; 2] = ["https://bnbench.fun", "https://testnet.bnbench.fun"];
const WINDOW: Duration = Duration::from_secs(60);
const COINS_FOR: Duration = Duration::from_secs(30);

struct App {
    near: Option<NearIntents>,
    http: reqwest::Client,
    bnbench_api: String,
    site: PathBuf,
    hits: Mutex<HashMap<String, (u32, Instant)>>,
    coins: Mutex<Option<(Instant, Value)>>,
    store: store::Store,
}

type Shared = Arc<App>;
type Body = Map<String, Value>;

/// Why a request failed, and how it is answered.
enum Fail {
    /// 400, with a code such as BAD_RECIPIENT.
    Bad(String),
    /// NEAR Intents' own error.
    Near(u16, String),
    /// 502: something behind this server did not answer.
    Down,
}

impl From<Error> for Fail {
    fn from(e: Error) -> Fail {
        match e {
            Error::Near { status, message } => Fail::Near(status, message),
            _ => Fail::Down,
        }
    }
}

fn answer(status: StatusCode, body: Value) -> Response {
    (status, [(header::CACHE_CONTROL, "no-store")], Json(body)).into_response()
}

impl App {
    fn limited(&self, path: &str, headers: &HeaderMap, max: u32) -> bool {
        let now = Instant::now();
        let mut hits = self.hits.lock().unwrap_or_else(|p| p.into_inner());
        if hits.len() > 10_000 {
            hits.retain(|_, (_, until)| *until > now);
        }
        // nginx sets X-Real-IP; without a proxy everybody shares one bucket.
        let ip = headers.get("x-real-ip").and_then(|v| v.to_str().ok()).unwrap_or("local");
        let hit = hits.entry(format!("{path} {ip}")).or_insert((0, now + WINDOW));
        if hit.1 <= now {
            *hit = (0, now + WINDOW);
        }
        hit.0 += 1;
        hit.0 > max
    }

    fn partner(&self) -> Result<&NearIntents, Fail> {
        self.near.as_ref().ok_or_else(|| Fail::Near(503, "NOT_CONFIGURED".into()))
    }

    async fn bnbench(&self, path: &str) -> Result<Value, Fail> {
        match http::json(&self.http, &format!("{}{path}", self.bnbench_api), None, &[], 10_000).await {
            Ok((200..=299, v)) => Ok(v),
            _ => Err(Fail::Down),
        }
    }
}

/// POST only, so addresses never land in an access log's URL.
async fn guarded<F, Fut>(app: &App, uri: &Uri, headers: &HeaderMap, text: String, max: u32, run: F) -> Response
where
    F: FnOnce(Body) -> Fut,
    Fut: Future<Output = Result<Value, Fail>>,
{
    if app.limited(uri.path(), headers, max) {
        return answer(StatusCode::TOO_MANY_REQUESTS, json!({ "error": "SLOW_DOWN" }));
    }
    let result = if text.encode_utf16().count() > 4_000 {
        Err(Fail::Bad("TOO_LONG".into()))
    } else {
        match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(body)) => run(body).await,
            _ => Err(Fail::Bad("BAD_JSON".into())),
        }
    };
    match result {
        Ok(v) => answer(StatusCode::OK, v),
        Err(Fail::Bad(code)) => answer(StatusCode::BAD_REQUEST, json!({ "error": code })),
        Err(Fail::Near(status, message)) => {
            let status = if status == 400 { StatusCode::BAD_REQUEST } else { StatusCode::BAD_GATEWAY };
            answer(status, json!({ "error": "NEAR", "message": message }))
        }
        Err(Fail::Down) => answer(StatusCode::BAD_GATEWAY, json!({ "error": "UNAVAILABLE" })),
    }
}

/// The checks on what the page sends, each failing with BAD_<FIELD>.
mod read {
    use super::*;

    fn field<'a>(b: &'a Body, k: &str, ok: impl Fn(&str) -> bool) -> Result<&'a str, Fail> {
        match b.get(k) {
            Some(Value::String(v)) if v.encode_utf16().count() <= 2_000 && ok(v) => Ok(v),
            _ => Err(Fail::Bad(format!("BAD_{}", k.to_uppercase()))),
        }
    }
    /// Letters, digits and `_.:-`, between `min` and `max` of them.
    fn plain(s: &str, min: usize, max: usize) -> bool {
        (min..=max).contains(&s.len())
            && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b':' | b'-'))
    }
    pub fn asset(b: &Body, k: &str) -> Result<Asset, Fail> {
        Ok(Asset::parse(field(b, k, |s| Asset::parse(s).is_some())?).expect("checked"))
    }
    pub fn payee(b: &Body, asset: Asset) -> Result<&str, Fail> {
        field(b, "recipient", |s| address_ok(asset, s))
    }
    pub fn amount(b: &Body) -> Result<u128, Fail> {
        let s = field(b, "amount", |s| {
            (1..=25).contains(&s.len()) && !s.starts_with('0') && s.bytes().all(|c| c.is_ascii_digit())
        })?;
        Ok(s.parse().expect("at most 25 digits"))
    }
    pub fn evm<'a>(b: &'a Body, k: &str) -> Result<&'a str, Fail> {
        field(b, k, |s| is_evm_address(s, false))
    }
    pub fn text<'a>(b: &'a Body, k: &str) -> Result<&'a str, Fail> {
        field(b, k, |s| !s.is_empty())
    }
    pub fn deposit_address(b: &Body) -> Result<&str, Fail> {
        field(b, "depositAddress", |s| plain(s, 20, 120))
    }
    pub fn memo(b: &Body) -> Result<Option<&str>, Fail> {
        match b.get("depositMemo") {
            None | Some(Value::Null) => Ok(None),
            _ => field(b, "depositMemo", |s| plain(s, 1, 120)).map(Some),
        }
    }
    pub fn dry(b: &Body) -> bool {
        b.get("dry") != Some(&Value::Bool(false))
    }
    /// `exact: true`: the amount is what the recipient gets, not what leaves the private balance.
    pub fn exact(b: &Body) -> bool {
        b.get("exact") == Some(&Value::Bool(true))
    }
}

async fn leave(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 40, |b| async move {
        let near = app.partner()?;
        let (asset, amount, vault) = (read::asset(&b, "asset")?, read::amount(&b)?, read::evm(&b, "vault")?);
        // no refundTo: refunds go into the private balance (Satoshi Launch asks for no address of the payer)
        let refund_to = match b.get("refundTo") {
            None | Some(Value::Null) => None,
            _ => Some(read::text(&b, "refundTo")?),
        };
        Ok(near.quote_leave(asset, amount, vault, refund_to, read::dry(&b)).await?)
    })
    .await
}

async fn pickup(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 20, |b| async move {
        let to = read::asset(&b, "to")?;
        let near = app.partner()?;
        let (asset, amount, vault, recipient) =
            (read::asset(&b, "asset")?, read::amount(&b)?, read::evm(&b, "vault")?, read::payee(&b, to)?);
        if read::exact(&b) {
            return Ok(near.quote_pickup_exact_out(asset, to, amount, vault, recipient, read::dry(&b)).await?);
        }
        Ok(near.quote_pickup(asset, to, amount, vault, recipient, read::dry(&b)).await?)
    })
    .await
}

async fn intent(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 20, |b| async move {
        let near = app.partner()?;
        Ok(near.generate_intent(read::evm(&b, "vault")?, read::deposit_address(&b)?).await?)
    })
    .await
}

async fn submit(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 20, |b| async move {
        let near = app.partner()?;
        let hash = near.submit_intent(read::text(&b, "payload")?, read::text(&b, "signature")?).await?;
        Ok(json!({ "intentHash": hash }))
    })
    .await
}

async fn status(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 60, |b| async move {
        let near = app.partner()?;
        Ok(json!({ "status": near.status(read::deposit_address(&b)?, read::memo(&b)?).await? }))
    })
    .await
}

/// A new Benchdrop address: its public lock, and the hash of the token that reads its inbox. Answers with the
/// address, which is a hash of both, so nobody can put a different lock under somebody's address.
async fn address_new(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 6, |b| async move {
        let id = app.store.add(read::text(&b, "lock")?, read::text(&b, "read")?).await.map_err(kept)?;
        Ok(json!({ "id": id }))
    })
    .await
}

/// An address's lock, for a sender's browser to check against the address and seal a drop under.
async fn address(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 60, |b| async move { app.store.find(read::text(&b, "id")?).await.map_err(kept) })
        .await
}

/// A drop sealed for an address, left in its inbox.
async fn sealed_leave(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 12, |b| async move {
        app.store.leave(read::text(&b, "id")?, read::text(&b, "sealed")?).await.map_err(kept)?;
        Ok(json!({}))
    })
    .await
}

/// The sealed drops waiting for an address, for the holder of its token.
async fn sealed_list(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 30, |b| async move {
        app.store.list(read::text(&b, "id")?, read::text(&b, "token")?).await.map_err(kept)
    })
    .await
}

/// Takes sealed drops out of an inbox, for the holder of its token: picked up, or junk.
async fn sealed_forget(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 30, |b| async move {
        let names: Vec<&str> = match b.get("names") {
            Some(Value::Array(list)) if list.len() <= 50 => list.iter().filter_map(Value::as_str).collect(),
            _ => return Err(Fail::Bad("BAD_NAMES".into())),
        };
        app.store.forget(read::text(&b, "id")?, read::text(&b, "token")?, &names).await.map_err(kept)?;
        Ok(json!({}))
    })
    .await
}

/// A refusal from the store, as the code the page explains.
fn kept(code: &'static str) -> Fail {
    if code == "UNAVAILABLE" { Fail::Down } else { Fail::Bad(code.into()) }
}

/// Only these fields of a BNBench API object, and only those it has.
fn pick(v: &Value, keys: &[&str]) -> Value {
    Value::Object(keys.iter().filter_map(|k| v.get(*k).map(|x| (k.to_string(), x.clone()))).collect())
}

/// The one-time wallet's crossings to Bitcoin, newest first.
async fn crossings(State(app): State<Shared>, uri: Uri, headers: HeaderMap, text: String) -> Response {
    let app = &*app;
    guarded(app, &uri, &headers, text, 60, |b| async move {
        let list = app.bnbench(&format!("/v1/bridge/crossings?limit=5&user={}", read::evm(&b, "courier")?)).await?;
        let list = list.as_array().ok_or(Fail::Down)?;
        Ok(list
            .iter()
            .filter(|c| c["dir"] == "toBitcoin")
            .map(|c| pick(c, &["token", "amount", "state", "bscTx", "btcTx"]))
            .collect())
    })
    .await
}

/// Coins whose Rune can already be sent to Bitcoin, biggest first. Kept for 30 seconds for everybody, and kept
/// past that when BNBench does not answer.
async fn coins(State(app): State<Shared>) -> Response {
    let fresh = app.coins.lock().unwrap_or_else(|p| p.into_inner()).clone().filter(|(at, _)| at.elapsed() < COINS_FOR);
    if let Some((_, body)) = fresh {
        return answer(StatusCode::OK, body);
    }
    let read = async {
        let (coins, site) = tokio::try_join!(app.bnbench("/v1/coins?sort=top"), app.bnbench("/v1/site"))?;
        let coins: Vec<Value> = coins
            .as_array()
            .ok_or(Fail::Down)?
            .iter()
            .filter(|c| c["bridgeEnabled"] == true)
            .map(|c| pick(c, &["token", "name", "symbol", "imageUri", "runeName", "priceBtcb"]))
            .collect();
        Ok::<_, Fail>(json!({ "btcUsd": site["etch"]["btcUsd"].as_f64(), "coins": coins }))
    };
    let mut cached = app.coins.lock().unwrap_or_else(|p| p.into_inner()).clone();
    if let Ok(body) = read.await {
        cached = Some((Instant::now(), body));
        *app.coins.lock().unwrap_or_else(|p| p.into_inner()) = cached.clone();
    }
    match cached {
        Some((_, body)) => answer(StatusCode::OK, body),
        None => answer(StatusCode::BAD_GATEWAY, json!({ "error": "UNAVAILABLE" })),
    }
}

/// The export has `pickup.html` beside a `pickup/` folder of other files, so `/pickup` is answered with the page
/// before the folder is looked at. Anything that is neither a page nor a file gets the 404 page.
async fn site(State(app): State<Shared>, req: Request) -> Response {
    let name = req.uri().path().trim_matches('/');
    let safe = Path::new(name).components().all(|c| matches!(c, Component::Normal(_)));
    if safe
        && !name.is_empty()
        && let Ok(html) = tokio::fs::read(app.site.join(format!("{name}.html"))).await
    {
        return ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response();
    }
    let files = ServeDir::new(&app.site).append_index_html_on_directories(true);
    match files.oneshot(req).await {
        Ok(res) if res.status() != StatusCode::NOT_FOUND => res.map(axum::body::Body::new),
        _ => {
            let html = tokio::fs::read(app.site.join("404.html")).await.unwrap_or_else(|_| b"Not found".to_vec());
            (StatusCode::NOT_FOUND, [(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
        }
    }
}

/// Built files never change under the same name; pages and the core are checked again on every visit.
async fn caching(req: Request, next: Next) -> Response {
    let built = req.uri().path().starts_with("/_next/static/");
    let mut res = next.run(req).await;
    if !res.headers().contains_key(header::CACHE_CONTROL) {
        // no-transform also stops Cloudflare from adding its analytics script to the pages.
        let value = if built { "public, max-age=31536000, immutable, no-transform" } else { "no-cache, no-transform" };
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(value));
    }
    res
}

fn csp() -> HeaderValue {
    let policy = [
        "default-src 'self'".to_owned(),
        // The core is WebAssembly: the browser compiles it, which this allows, but runs no other text as code.
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'".to_owned(),
        "style-src 'self' 'unsafe-inline'".to_owned(),
        "img-src 'self' data: https://bnbench.fun".to_owned(),
        format!("connect-src {}", CONNECT.join(" ")),
        "frame-ancestors 'none'".to_owned(),
        "base-uri 'none'".to_owned(),
        "form-action 'self'".to_owned(),
    ];
    HeaderValue::from_str(&policy.join("; ")).expect("plain text")
}

fn router(app: Shared) -> Router {
    let set = |name: &'static str, value: HeaderValue| {
        SetResponseHeaderLayer::overriding(HeaderName::from_static(name), value)
    };
    let partners = CorsLayer::new()
        .allow_origin(AllowOrigin::list(PARTNERS.map(HeaderValue::from_static)))
        .allow_methods([axum::http::Method::POST])
        .allow_headers([header::CONTENT_TYPE])
        .max_age(Duration::from_secs(3_600));
    let near = Router::new()
        .route("/api/near/leave", post(leave))
        .route("/api/near/pickup", post(pickup))
        .route("/api/near/intent", post(intent))
        .route("/api/near/submit", post(submit))
        .route("/api/near/status", post(status))
        .layer(partners);
    Router::new()
        .merge(near)
        .route("/api/crossings", post(crossings))
        .route("/api/address/new", post(address_new))
        .route("/api/address", post(address))
        .route("/api/sealed/leave", post(sealed_leave))
        .route("/api/sealed/list", post(sealed_list))
        .route("/api/sealed/forget", post(sealed_forget))
        .route("/api/coins", get(coins))
        .fallback(site)
        .with_state(app)
        .layer(middleware::from_fn(caching))
        .layer(set("referrer-policy", HeaderValue::from_static("no-referrer")))
        .layer(set("x-content-type-options", HeaderValue::from_static("nosniff")))
        .layer(set("content-security-policy", csp()))
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    let env =
        |k: &str, default: &str| std::env::var(k).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| default.to_owned());
    let partner_key = std::env::var("NEAR_PARTNER_KEY").ok().filter(|k| !k.is_empty());
    let data = PathBuf::from(env("DATA_DIR", "data"));
    let store = store::Store::open(data.clone()).await.unwrap_or_else(|e| panic!("cannot use {}: {e}", data.display()));
    let app = Arc::new(App {
        near: partner_key.clone().map(|k| NearIntents::new(Some(k))),
        http: http::client(),
        bnbench_api: env("BNBENCH_API", "https://api.bnbench.fun"),
        site: PathBuf::from(env("SITE_DIR", "out")),
        hits: Mutex::default(),
        coins: Mutex::default(),
        store,
    });
    let at = format!("{}:{}", env("HOST", "127.0.0.1"), env("PORT", "3070"));
    let listener = tokio::net::TcpListener::bind(&at).await.unwrap_or_else(|e| panic!("cannot listen on {at}: {e}"));
    println!(
        "Benchdrop on http://{at}, page from {}, addresses in {}, NEAR partner key {}",
        app.site.display(),
        data.display(),
        if partner_key.is_some() { "set" } else { "MISSING" }
    );
    let stop = async {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
    };
    axum::serve(listener, router(app)).with_graceful_shutdown(stop).await.expect("server");
}
