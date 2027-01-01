//! Keeps the computer from sleeping while an agent works (Settings › General,
//! "Keep the computer awake"). The page asks when the first turn starts and
//! lets go when the last one ends; the screen may still turn off. The request
//! belongs to this process, so the system drops it if the app dies.
//! Linux asks the session's own power manager over D-Bus, Windows uses
//! SetThreadExecutionState. Desktop only: not in web/dispatch.rs.

use parking_lot::Mutex;

static HELD: Mutex<Option<platform::Hold>> = Mutex::new(None);

/// False when this system offers no way to ask; asking twice is harmless.
#[tauri::command(async)]
pub fn keep_awake(on: bool) -> bool {
    let mut held = HELD.lock();
    if !on {
        if let Some(hold) = held.take() {
            platform::release(hold);
        }
        return true;
    }
    if held.is_none() {
        *held = platform::hold();
    }
    held.is_some()
}

#[cfg(target_os = "linux")]
mod platform {
    use gtk::gio::{bus_get_sync, BusType, Cancellable, DBusCallFlags, DBusConnection};
    use gtk::glib::{prelude::ToVariant, Variant};

    const TIMEOUT_MS: i32 = 2000;
    const REASON: &str = "An agent is working";
    /// org.gnome.SessionManager: inhibit suspending, not the screen.
    const GNOME_SUSPEND: u32 = 4;

    struct Manager {
        name: &'static str,
        path: &'static str,
        interface: &'static str,
        release: &'static str,
    }

    const GNOME: Manager = Manager {
        name: "org.gnome.SessionManager",
        path: "/org/gnome/SessionManager",
        interface: "org.gnome.SessionManager",
        release: "Uninhibit",
    };
    /// KDE, Xfce and the others that follow the freedesktop interface.
    const FREEDESKTOP: Manager = Manager {
        name: "org.freedesktop.PowerManagement",
        path: "/org/freedesktop/PowerManagement/Inhibit",
        interface: "org.freedesktop.PowerManagement.Inhibit",
        release: "UnInhibit",
    };

    pub struct Hold {
        bus: DBusConnection,
        manager: &'static Manager,
        cookie: u32,
    }

    fn call(bus: &DBusConnection, manager: &Manager, method: &str, args: &Variant) -> Option<Variant> {
        bus.call_sync(
            Some(manager.name),
            manager.path,
            manager.interface,
            method,
            Some(args),
            None,
            DBusCallFlags::NONE,
            TIMEOUT_MS,
            Cancellable::NONE,
        )
        .ok()
    }

    pub fn hold() -> Option<Hold> {
        let bus = bus_get_sync(BusType::Session, Cancellable::NONE).ok()?;
        let attempts = [
            (&GNOME, ("Kitsubi", 0u32, REASON, GNOME_SUSPEND).to_variant()),
            (&FREEDESKTOP, ("Kitsubi", REASON).to_variant()),
        ];
        for (manager, args) in attempts {
            let cookie = call(&bus, manager, "Inhibit", &args).and_then(|reply| reply.get::<(u32,)>());
            if let Some((cookie,)) = cookie {
                return Some(Hold { bus, manager, cookie });
            }
        }
        None
    }

    pub fn release(hold: Hold) {
        let Hold { bus, manager, cookie } = hold;
        if call(&bus, manager, manager.release, &(cookie,).to_variant()).is_none() {
            eprintln!("[keep-awake] the session did not take the request back");
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::sync::mpsc::{channel, Sender};
    use windows::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED,
    };

    /// The state belongs to the thread that set it, so one stays parked for
    /// as long as it holds. Dropping the sender ends it.
    pub struct Hold(#[allow(dead_code)] Sender<()>);

    pub fn hold() -> Option<Hold> {
        let (end, ended) = channel::<()>();
        let (ready, set) = channel::<bool>();
        std::thread::Builder::new()
            .name("keep-awake".into())
            .spawn(move || {
                // SAFETY: no pointers; the flags only affect this thread.
                let previous = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                let _ = ready.send(previous.0 != 0);
                let _ = ended.recv();
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            })
            .ok()?;
        set.recv().ok()?.then_some(Hold(end))
    }

    pub fn release(hold: Hold) {
        drop(hold);
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod platform {
    pub struct Hold;

    pub fn hold() -> Option<Hold> {
        None
    }

    pub fn release(_hold: Hold) {}
}
