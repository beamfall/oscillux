// SPDX-License-Identifier: AGPL-3.0-only
//! wasm-bindgen adapter over the C interface in `ffi/include/oscillux.h`.
//!
//! Every header export is either called here or listed with a reason in `docs/packaging.md`;
//! `tests/coverage.rs` fails when one is neither. Handles own caller-visible buffers that are
//! allocated once at construction, so frame calls (`push`, `pushF64`, `pushExt`, `pushExtF64`,
//! `process`, `processExt`, `measure`, `admit`, `measureRgb`, `admitRgb`, `evaluate`, `record`,
//! `pack`, and the transition `request`, `update`, `status`) do not allocate. Neither do the CD+G
//! frame calls (`advanceToTime`, `advanceToPack`, `state`, `screen`, `windowRgba`).
//! Configuration objects are plain value classes whose constructors write the C defaults.
use core::ffi::CStr;
use core::ptr::null_mut;

use oscillux::{OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_OK};
use wasm_bindgen::prelude::*;

const INVALID: i32 = OSCILLUX_ERR_INVALID_ARGUMENT;

/// Returns `OSCILLUX_ABI_VERSION` of the linked core.
#[wasm_bindgen(js_name = abiVersion)]
pub fn abi_version() -> u32 {
    oscillux::oscillux_abi_version()
}

/// Release version of the linked core, packed as `major << 16 | minor << 8 | patch`.
#[wasm_bindgen]
pub fn version() -> u32 {
    oscillux::oscillux_version()
}

/// Short English description of a status code (0 ok, -1 null, -2 invalid argument, -3 panic).
#[wasm_bindgen(js_name = statusString)]
pub fn status_string(status: i32) -> String {
    // SAFETY: the C contract returns a static, NUL-terminated, never-null string.
    let text = unsafe { CStr::from_ptr(oscillux::oscillux_status_string(status)) };
    text.to_string_lossy().into_owned()
}

/// The wasm memory every `*Ptr()` offset refers to. Obtain views after constructing adapters
/// and recreate them after any memory growth.
#[wasm_bindgen(js_name = wasmMemory, unchecked_return_type = "WebAssembly.Memory")]
pub fn wasm_memory() -> JsValue {
    wasm_bindgen::memory()
}

/// Turns a refused create into an `Error` naming the status.
fn refused(what: &str, status: i32) -> JsError {
    JsError::new(&format!("{what}: {}", status_string(status)))
}

/// Getter/setter pairs exposing the wrapped C struct's fields under camelCase names.
macro_rules! fields {
    ($class:ident { $($(#[$doc:meta])* $field:ident, $set:ident, $js:ident: $ty:ty;)* }) => {
        #[wasm_bindgen]
        impl $class {
            $(
                $(#[$doc])*
                #[wasm_bindgen(getter = $js)]
                pub fn $field(&self) -> $ty {
                    self.0.$field
                }
                #[wasm_bindgen(setter = $js)]
                pub fn $set(&mut self, value: $ty) {
                    self.0.$field = value;
                }
            )*
        }
    };
}

#[cfg(feature = "media")]
mod media;
#[cfg(feature = "runtime")]
mod runtime;
