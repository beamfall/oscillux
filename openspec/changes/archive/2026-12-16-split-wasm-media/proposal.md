<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Keep the web runtime within budget

CORE-4637 addresses a release build of 142,553 gzip bytes after five new media features.
Keep the existing npm entry and 100 KiB limit. Give the new bindings a separate entry
in the same package with its own memory, declarations and identical size limit.
Existing hosts need no additional download at runtime.
