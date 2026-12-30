use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

struct OverlayState {
    click_through: AtomicBool,
}

#[cfg(windows)]
fn set_no_activate_style(window: &WebviewWindow, enable: bool) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_NOACTIVATE,
    };

    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = raw_hwnd.0 as HWND;
        unsafe {
            let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next = if enable {
                current | (WS_EX_NOACTIVATE as isize)
            } else {
                current & !(WS_EX_NOACTIVATE as isize)
            };
            if next != current {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
                SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }
}

#[cfg(not(windows))]
fn set_no_activate_style(_window: &WebviewWindow, _enable: bool) {}

fn show_without_stealing_focus(window: &WebviewWindow, keep_no_activate: bool) {
    // Temporarily apply WS_EX_NOACTIVATE while showing so PoE2 keeps focus.
    if !keep_no_activate {
        set_no_activate_style(window, true);
    }
    let _ = window.show();
    if !keep_no_activate {
        set_no_activate_style(window, false);
    }
}

fn apply_click_through(app: &AppHandle, enabled: bool) -> Result<bool, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main overlay window not found".to_string())?;
    let state = app.state::<OverlayState>();

    window
        .set_ignore_cursor_events(enabled)
        .map_err(|e| format!("Failed to update cursor pass-through: {e}"))?;
    set_no_activate_style(&window, enabled);
    state.click_through.store(enabled, Ordering::SeqCst);

    let _ = app.emit("overlay:click-through", enabled);
    Ok(enabled)
}

fn perform_toggle_visibility(app: &AppHandle) -> Result<bool, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main overlay window not found".to_string())?;
    let state = app.state::<OverlayState>();

    let visible = window
        .is_visible()
        .map_err(|e| format!("Failed to read window visibility: {e}"))?;

    if visible {
        window
            .hide()
            .map_err(|e| format!("Failed to hide overlay: {e}"))?;
        let _ = app.emit("overlay:visibility", false);
        Ok(false)
    } else {
        let keep_no_activate = state.click_through.load(Ordering::SeqCst);
        show_without_stealing_focus(&window, keep_no_activate);
        let _ = app.emit("overlay:visibility", true);
        Ok(true)
    }
}

#[tauri::command]
fn toggle_overlay(app: AppHandle) -> Result<bool, String> {
    perform_toggle_visibility(&app)
}

#[tauri::command]
fn hide_overlay(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main overlay window not found".to_string())?;
    window
        .hide()
        .map_err(|e| format!("Failed to hide overlay: {e}"))?;
    let _ = app.emit("overlay:visibility", false);
    Ok(())
}

#[tauri::command]
fn set_click_through(app: AppHandle, enabled: bool) -> Result<bool, String> {
    apply_click_through(&app, enabled)
}

#[tauri::command]
fn get_click_through(state: State<'_, OverlayState>) -> bool {
    state.click_through.load(Ordering::SeqCst)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let toggle_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyD);
    let click_through_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyX);

    tauri::Builder::default()
        .manage(OverlayState {
            click_through: AtomicBool::new(false),
        })
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &toggle_shortcut {
                        let _ = perform_toggle_visibility(app);
                    } else if shortcut == &click_through_shortcut {
                        let current = app.state::<OverlayState>().click_through.load(Ordering::SeqCst);
                        let _ = apply_click_through(app, !current);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let gs = app.global_shortcut();
            if let Err(err) = gs.register(toggle_shortcut) {
                eprintln!("Warning: Failed to register Alt+D global shortcut: {err}");
            }
            if let Err(err) = gs.register(click_through_shortcut) {
                eprintln!("Warning: Failed to register Alt+X global shortcut: {err}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            toggle_overlay,
            hide_overlay,
            set_click_through,
            get_click_through
        ])
        .run(tauri::generate_context!())
        .expect("error while running PoE2 Helper overlay");
}
