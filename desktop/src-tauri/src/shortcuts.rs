use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};

pub const DEFAULT_CAPTURE_SELECTION: &str = "Ctrl+Shift+H";
pub const DEFAULT_SCREEN_OCR: &str = "Ctrl+Shift+O";
pub const DEFAULT_SPOTLIGHT: &str = "Ctrl+Shift+M";
pub const DEFAULT_MICRO_REVIEW: &str = "Ctrl+Shift+R";

fn default_micro_review() -> String {
    DEFAULT_MICRO_REVIEW.to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopShortcuts {
    pub capture_selection: String,
    pub screen_ocr: String,
    pub spotlight: String,
    #[serde(default = "default_micro_review")]
    pub micro_review: String,
}

impl Default for DesktopShortcuts {
    fn default() -> Self {
        Self {
            capture_selection: DEFAULT_CAPTURE_SELECTION.to_string(),
            screen_ocr: DEFAULT_SCREEN_OCR.to_string(),
            spotlight: DEFAULT_SPOTLIGHT.to_string(),
            micro_review: DEFAULT_MICRO_REVIEW.to_string(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ParsedShortcuts {
    pub normalized: DesktopShortcuts,
    pub capture_selection: Shortcut,
    pub screen_ocr: Shortcut,
    pub spotlight: Shortcut,
    pub micro_review: Shortcut,
}

fn parse_key_token(token: &str) -> Result<(&'static str, Code), String> {
    match token.to_ascii_uppercase().as_str() {
        "A" => Ok(("A", Code::KeyA)),
        "B" => Ok(("B", Code::KeyB)),
        "C" => Ok(("C", Code::KeyC)),
        "D" => Ok(("D", Code::KeyD)),
        "E" => Ok(("E", Code::KeyE)),
        "F" => Ok(("F", Code::KeyF)),
        "G" => Ok(("G", Code::KeyG)),
        "H" => Ok(("H", Code::KeyH)),
        "I" => Ok(("I", Code::KeyI)),
        "J" => Ok(("J", Code::KeyJ)),
        "K" => Ok(("K", Code::KeyK)),
        "L" => Ok(("L", Code::KeyL)),
        "M" => Ok(("M", Code::KeyM)),
        "N" => Ok(("N", Code::KeyN)),
        "O" => Ok(("O", Code::KeyO)),
        "P" => Ok(("P", Code::KeyP)),
        "Q" => Ok(("Q", Code::KeyQ)),
        "R" => Ok(("R", Code::KeyR)),
        "S" => Ok(("S", Code::KeyS)),
        "T" => Ok(("T", Code::KeyT)),
        "U" => Ok(("U", Code::KeyU)),
        "V" => Ok(("V", Code::KeyV)),
        "W" => Ok(("W", Code::KeyW)),
        "X" => Ok(("X", Code::KeyX)),
        "Y" => Ok(("Y", Code::KeyY)),
        "Z" => Ok(("Z", Code::KeyZ)),
        "0" => Ok(("0", Code::Digit0)),
        "1" => Ok(("1", Code::Digit1)),
        "2" => Ok(("2", Code::Digit2)),
        "3" => Ok(("3", Code::Digit3)),
        "4" => Ok(("4", Code::Digit4)),
        "5" => Ok(("5", Code::Digit5)),
        "6" => Ok(("6", Code::Digit6)),
        "7" => Ok(("7", Code::Digit7)),
        "8" => Ok(("8", Code::Digit8)),
        "9" => Ok(("9", Code::Digit9)),
        "SPACE" => Ok(("Space", Code::Space)),
        "TAB" => Ok(("Tab", Code::Tab)),
        "ENTER" | "RETURN" => Ok(("Enter", Code::Enter)),
        "BACKSPACE" => Ok(("Backspace", Code::Backspace)),
        "INSERT" => Ok(("Insert", Code::Insert)),
        "DELETE" | "DEL" => Ok(("Delete", Code::Delete)),
        "HOME" => Ok(("Home", Code::Home)),
        "END" => Ok(("End", Code::End)),
        "PAGEUP" | "PGUP" => Ok(("PageUp", Code::PageUp)),
        "PAGEDOWN" | "PGDN" => Ok(("PageDown", Code::PageDown)),
        "UP" | "ARROWUP" => Ok(("Up", Code::ArrowUp)),
        "DOWN" | "ARROWDOWN" => Ok(("Down", Code::ArrowDown)),
        "LEFT" | "ARROWLEFT" => Ok(("Left", Code::ArrowLeft)),
        "RIGHT" | "ARROWRIGHT" => Ok(("Right", Code::ArrowRight)),
        "F1" => Ok(("F1", Code::F1)),
        "F2" => Ok(("F2", Code::F2)),
        "F3" => Ok(("F3", Code::F3)),
        "F4" => Ok(("F4", Code::F4)),
        "F5" => Ok(("F5", Code::F5)),
        "F6" => Ok(("F6", Code::F6)),
        "F7" => Ok(("F7", Code::F7)),
        "F8" => Ok(("F8", Code::F8)),
        "F9" => Ok(("F9", Code::F9)),
        "F10" => Ok(("F10", Code::F10)),
        "F11" => Ok(("F11", Code::F11)),
        "F12" => Ok(("F12", Code::F12)),
        "-" | "MINUS" => Ok(("-", Code::Minus)),
        "=" | "EQUAL" => Ok(("=", Code::Equal)),
        "[" | "BRACKETLEFT" => Ok(("[", Code::BracketLeft)),
        "]" | "BRACKETRIGHT" => Ok(("]", Code::BracketRight)),
        ";" | "SEMICOLON" => Ok((";", Code::Semicolon)),
        "'" | "QUOTE" => Ok(("'", Code::Quote)),
        "," | "COMMA" => Ok((",", Code::Comma)),
        "." | "PERIOD" => Ok((".", Code::Period)),
        "/" | "SLASH" => Ok(("/", Code::Slash)),
        "\\" | "BACKSLASH" => Ok(("\\", Code::Backslash)),
        "`" | "BACKQUOTE" => Ok(("`", Code::Backquote)),
        other => Err(format!("Unsupported shortcut key: {other}")),
    }
}

/// Parses and canonicalizes a shortcut string like `"ctrl + shift + h"` -> `"Ctrl+Shift+H"`.
pub fn parse_shortcut_str(raw: &str) -> Result<(String, Shortcut), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Shortcut cannot be empty".to_string());
    }

    let mut has_ctrl = false;
    let mut has_alt = false;
    let mut has_shift = false;
    let mut has_super = false;
    let mut key: Option<(&'static str, Code)> = None;

    for part in trimmed.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" | "commandorcontrol" => has_ctrl = true,
            "alt" | "option" => has_alt = true,
            "shift" => has_shift = true,
            "super" | "win" | "meta" | "cmd" | "command" => has_super = true,
            _ => {
                if key.is_some() {
                    return Err(format!("Shortcut \"{trimmed}\" has more than one main key"));
                }
                key = Some(parse_key_token(part)?);
            }
        }
    }

    let (key_label, code) =
        key.ok_or_else(|| format!("Shortcut \"{trimmed}\" is missing a main key"))?;

    if !has_ctrl && !has_alt && !has_super {
        return Err("Global shortcuts must include Ctrl, Alt, or Win".to_string());
    }

    let mut modifiers = Modifiers::empty();
    let mut parts: Vec<&str> = Vec::new();
    if has_ctrl {
        modifiers |= Modifiers::CONTROL;
        parts.push("Ctrl");
    }
    if has_alt {
        modifiers |= Modifiers::ALT;
        parts.push("Alt");
    }
    if has_shift {
        modifiers |= Modifiers::SHIFT;
        parts.push("Shift");
    }
    if has_super {
        modifiers |= Modifiers::SUPER;
        parts.push("Win");
    }
    parts.push(key_label);

    Ok((parts.join("+"), Shortcut::new(Some(modifiers), code)))
}

/// Validates and normalizes all four desktop shortcuts, rejecting duplicate bindings.
pub fn parse_desktop_shortcuts(input: &DesktopShortcuts) -> Result<ParsedShortcuts, String> {
    let (cap_norm, cap_sc) = parse_shortcut_str(&input.capture_selection)
        .map_err(|e| format!("Capture selection shortcut: {e}"))?;
    let (ocr_norm, ocr_sc) =
        parse_shortcut_str(&input.screen_ocr).map_err(|e| format!("Screen OCR shortcut: {e}"))?;
    let (spot_norm, spot_sc) =
        parse_shortcut_str(&input.spotlight).map_err(|e| format!("Spotlight shortcut: {e}"))?;
    let (rev_norm, rev_sc) = parse_shortcut_str(&input.micro_review)
        .map_err(|e| format!("Micro-Review shortcut: {e}"))?;

    let mut seen = HashSet::new();
    for norm in [&cap_norm, &ocr_norm, &spot_norm, &rev_norm] {
        if !seen.insert(norm.clone()) {
            return Err(format!(
                "Duplicate shortcut \"{norm}\" — each action must use a unique shortcut"
            ));
        }
    }

    Ok(ParsedShortcuts {
        normalized: DesktopShortcuts {
            capture_selection: cap_norm,
            screen_ocr: ocr_norm,
            spotlight: spot_norm,
            micro_review: rev_norm,
        },
        capture_selection: cap_sc,
        screen_ocr: ocr_sc,
        spotlight: spot_sc,
        micro_review: rev_sc,
    })
}

fn shortcuts_file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("shortcuts.json"))
}

pub fn load_persisted_shortcuts(app: &AppHandle) -> DesktopShortcuts {
    let Some(path) = shortcuts_file_path(app) else {
        return DesktopShortcuts::default();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return DesktopShortcuts::default();
    };
    let Ok(parsed_json) = serde_json::from_str::<DesktopShortcuts>(&raw) else {
        return DesktopShortcuts::default();
    };
    match parse_desktop_shortcuts(&parsed_json) {
        Ok(valid) => valid.normalized,
        Err(_) => DesktopShortcuts::default(),
    }
}

pub fn save_persisted_shortcuts(app: &AppHandle, shortcuts: &DesktopShortcuts) -> Result<(), String> {
    let path = shortcuts_file_path(app)
        .ok_or_else(|| "Could not resolve desktop config directory".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create config directory: {err}"))?;
    }
    let json = serde_json::to_string_pretty(shortcuts)
        .map_err(|err| format!("Failed to serialize shortcuts: {err}"))?;
    std::fs::write(path, json).map_err(|err| format!("Failed to save shortcuts: {err}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalizes_valid_shortcuts() {
        let (norm, _) = parse_shortcut_str("ctrl + shift + h").expect("valid");
        assert_eq!(norm, "Ctrl+Shift+H");

        let (norm2, _) = parse_shortcut_str("alt+space").expect("valid");
        assert_eq!(norm2, "Alt+Space");

        let (norm3, _) = parse_shortcut_str("shift + ctrl + f9").expect("valid");
        assert_eq!(norm3, "Ctrl+Shift+F9");
    }

    #[test]
    fn rejects_invalid_or_modifierless_shortcuts() {
        assert!(parse_shortcut_str("").is_err());
        assert!(parse_shortcut_str("H").is_err());
        assert!(parse_shortcut_str("Shift+H").is_err());
        assert!(parse_shortcut_str("Ctrl+Shift").is_err());
        assert!(parse_shortcut_str("Ctrl+A+B").is_err());
    }

    #[test]
    fn rejects_duplicate_shortcuts_across_actions() {
        let dup = DesktopShortcuts {
            capture_selection: "Ctrl+Shift+H".to_string(),
            screen_ocr: "ctrl+shift+h".to_string(),
            spotlight: "Ctrl+Shift+M".to_string(),
            micro_review: "Ctrl+Shift+R".to_string(),
        };
        assert!(parse_desktop_shortcuts(&dup).is_err());
    }

    #[test]
    fn accepts_distinct_custom_shortcuts() {
        let custom = DesktopShortcuts {
            capture_selection: "ctrl+alt+h".to_string(),
            screen_ocr: "ctrl+alt+o".to_string(),
            spotlight: "alt+space".to_string(),
            micro_review: "ctrl+alt+r".to_string(),
        };
        let parsed = parse_desktop_shortcuts(&custom).expect("valid custom set");
        assert_eq!(parsed.normalized.capture_selection, "Ctrl+Alt+H");
        assert_eq!(parsed.normalized.screen_ocr, "Ctrl+Alt+O");
        assert_eq!(parsed.normalized.spotlight, "Alt+Space");
        assert_eq!(parsed.normalized.micro_review, "Ctrl+Alt+R");
    }

    #[test]
    fn deserializes_legacy_shortcuts_json_with_default_micro_review() {
        let legacy = r#"{"captureSelection":"Ctrl+Alt+H","screenOcr":"Ctrl+Alt+O","spotlight":"Alt+Space"}"#;
        let parsed: DesktopShortcuts = serde_json::from_str(legacy).expect("valid legacy json");
        assert_eq!(parsed.micro_review, DEFAULT_MICRO_REVIEW);
    }
}
