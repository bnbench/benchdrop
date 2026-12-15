//! Benchdrop's core. Everything that touches a key, an address or money lives here, in one place, and runs
//! the same in the browser (as WebAssembly) and on the server.
//!
//! - [`link`]: the secret link and the two keys it opens.
//! - [`address`]: which addresses money may be sent to, checksums included.
//! - [`near`]: NEAR Intents, and the check on what a drop's key agrees to sign.
//! - [`pickup`]: buying a BNBench coin and sending it to Bitcoin as a Rune.

pub mod abi;
pub mod address;
pub mod chain;
mod error;
pub mod http;
pub mod link;
pub mod near;
pub mod pickup;
pub mod time;

pub use alloy_primitives;
pub use error::{Error, Result};
