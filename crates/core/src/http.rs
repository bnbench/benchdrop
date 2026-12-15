//! JSON over HTTP, through the browser's `fetch` in WebAssembly and through reqwest on the server.

use crate::{Error, Result};
use serde_json::Value;

pub fn client() -> reqwest::Client {
    reqwest::Client::new()
}

/// Sends `body` as JSON (or a GET without one) and returns the status and the JSON answer, `{}` when the answer
/// is not JSON. Only a failure to get any answer is an error here.
pub async fn json(
    http: &reqwest::Client,
    url: &str,
    body: Option<&Value>,
    headers: &[(&str, &str)],
    timeout_ms: u64,
) -> Result<(u16, Value)> {
    let mut req = match body {
        Some(b) => http.post(url).json(b),
        None => http.get(url).header("content-type", "application/json"),
    };
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        req = req.timeout(std::time::Duration::from_millis(timeout_ms));
    }
    #[cfg(target_arch = "wasm32")]
    let _ = timeout_ms;
    let res = req.send().await.map_err(|e| Error::Network(e.without_url().to_string()))?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| Error::Network(e.without_url().to_string()))?;
    Ok((status, serde_json::from_str(&text).unwrap_or_else(|_| Value::Object(Default::default()))))
}
