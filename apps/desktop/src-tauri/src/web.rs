//! Facciata di thock-remote: il server dell'accesso in LAN sta nel crate;
//! qui resta la tabella che instrada i comandi ricevuti (dispatch.rs), che lib.rs
//! installa all'avvio.

pub use thock_remote::web::*;

pub(crate) mod dispatch;
