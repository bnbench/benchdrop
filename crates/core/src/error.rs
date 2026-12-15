use std::fmt;

/// What went wrong. A [`Error::Code`] is one the page explains to the person, such as `BAD_LINK`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    Code(&'static str),
    /// NEAR Intents answered with an error, with its HTTP status.
    Near {
        status: u16,
        message: String,
    },
    /// A server or node could not be reached, or answered something unreadable.
    Network(String),
    /// A node refused a call, such as a transaction that would revert.
    Rpc(String),
}

impl Error {
    /// The code, when there is one.
    pub fn code(&self) -> Option<&'static str> {
        match self {
            Error::Code(c) => Some(c),
            _ => None,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Code(c) => f.write_str(c),
            Error::Near { message, .. } | Error::Network(message) | Error::Rpc(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

pub(crate) const fn code(c: &'static str) -> Error {
    Error::Code(c)
}
