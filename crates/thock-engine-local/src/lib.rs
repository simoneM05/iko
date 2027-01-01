//! Motore "local": i modelli `.gguf` di una cartella scelta dall'utente, senza
//! nessun CLI di mezzo. L'app avvia da sé `llama-server` (llama.cpp) sul
//! computer, gli parla in HTTP su 127.0.0.1 e lo spegne quando non serve.
//!
//! - `local`: il motore visto dall'host;
//! - `models`: i file della cartella, cioè il catalogo;
//! - `server`: il processo `llama-server` (uno solo, un modello alla volta);
//! - `stream`: la risposta a pezzi del server;
//! - `tools`: elenco, lettura, ricerca e creazione di file nella cartella aperta;
//! - `app`: la finestra di Kitsubi (pagine web, altre chat citate), se l'utente lo permette;
//! - `session`: la conversazione su disco (nessun CLI la salva per noi);
//! - `turn`: il turno, dal messaggio alla risposta.
//!
//! Livello: motore (thock-engine-api, thock-settings, thock-core).

pub mod local;
pub mod models;
pub mod server;
mod app;
mod session;
mod stream;
mod tools;
pub mod turn;
