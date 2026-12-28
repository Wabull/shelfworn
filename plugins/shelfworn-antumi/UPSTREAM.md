# Upstream review

The Orca parity milestone is 186fb422be2b94b67f7493a0696215101230f45d. It carries the verified single-shelf archive and its Antumi host adapter. The follow-up preserves that shelf and applies the diagnostics findings below.

| Revision reviewed | Finding | Candidate disposition |
| --- | --- | --- |
| [icacerescai/shelfworn main](https://github.com/icacerescai/shelfworn/commit/a0ee27d63da35deb0e4abd4194dbd87c87d29536) | Standalone app with its own player, library and host. The pinned main tip changes documentation. | Keep the Orca renderer and Antumi boundary. |
| [0.5.2 preview](https://github.com/icacerescai/shelfworn/commit/5451535136cbdbc84d9bc60042337eef6b7b5231) | The pinned commit changes timed comics reader touch and gamepad tests. The fork delta also includes progress and scan notices, Android and desktop integration, and comics/PDF support. | Use the scan diagnostic approach at the Orca bridge. Leave the comics reader, native host code and standalone app surfaces for a separate scope. |
| [Library diagnostics](https://github.com/icacerescai/shelfworn/commit/5f0a79932c6e06a163ca50166f5dffbb0db111ee) | The upstream change distinguishes trouble while discovering and reading a library. | Surface partial scans in the existing shelf notice and retain the original index classifications through the partial result. Preserve the active shelf if clearing the saved folder fails. |
| [Artwork change](https://github.com/icacerescai/shelfworn/commit/9ab6e53a731d06f4be5e480a7cb7a5df812f9766) and [hidden view cache](https://github.com/icacerescai/shelfworn/commit/47b7704a5bd4f839af0aa8d5af8c85b06d31cc7a) | The standalone UI changes when it loads artwork and drops its view caches. | Keep Orca's existing texture disposal and the Antumi frame lifecycle. |
| Preview player and shuffle | The standalone shuffle relies on the player's complete line, history, follow, and interruptible queue-fill contracts. | Retain the Orca shelf's queue filtering, Nuclear playback order and simulated Nuclear shuffle command. Collection-wide local shuffle and shuffle across filtered local albums remain held. |

The separate preview repository did not grant read access. Its exact commit and its ancestry were available through the main repository's fork network. The private Orca snapshot did not resolve in the public comparison endpoint, so the review used the two public pins and the verified local Orca archive.

The same follow-up keeps native Spotube as the default, displays paired transport failures in the existing shelf notice, and requires an observed paused state on the paired socket before handing audio to Scratch Deck. The transport tests simulate permission, a positive pause response, an absent acknowledgement and an offline endpoint.
