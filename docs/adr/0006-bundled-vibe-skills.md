# ADR 0006: permit Vibe's pinned bundled skill catalogue

Status: owner-approved on 2026-10-15; implemented in the workflow candidate and
part of 2.0.1.

The target check of the first repaired candidate (ADR 0005) found packaged
plugin skills listed despite the setting
disabled_skills=["*"]. The owner explicitly requested: "Let vibe have own skills".
The previous empty-catalogue rule was a Supervisor policy choice, not evidence
that any skill executed or bypassed a tool permission.

Accept only these skill names shipped by pinned Vibe 2.26.1: vibe:create-plugin,
vibe:skill-creator, vibe:vibe, vibe:worktree. Every reported entry must have source
plugin, scope builtin, registry null and a unique name. Missing provenance,
unknown names and user/global/project/registry lookalikes remain failures. An
empty or filtered subset is also acceptable. The per-start installed-distribution
pin still covers the packaged plugin manifest, skill files and projection code.
This is installed-snapshot integrity, not provenance from a published wheel.

Keep disabled_skills=["*"] to suppress root SkillManager user/project skills.
The unified packaged plugin catalogue follows a separate path and is permitted
explicitly. config/read.skillsCount must remain zero because that response counts
non-builtin root skills; it is not the packaged plugin inventory.

Skill guidance does not grant execution authority. Do not add a skill, shell,
network or other tool to the profile as a side effect of accepting the catalogue.
Keep exact runtime tool read-back, per-call path/approval checks, isolated edit
worktrees and no automatic application. Bundled worktree or plugin guidance may
describe actions the Supervisor refuses; its instructions do not override the
user task or these controls. User and project skill directories remain untrusted.

Report the accepted skill names and provenance without copying prompt bodies.
Regression tests cover allowed catalogue entries, duplicate/unknown names,
project/global/registry spoofing, missing provenance and an unchanged tool list.
New installed conformance is required; do not relabel that candidate's failure as
success.

## Amendment, 2026-12-02: accepted by origin

Owner-approved on 2026-12-02; implemented in 2.2.3.

The fixed list of names made every preparation and run fail as soon as a Vibe
release shipped one more bundled skill, although no skill grants a tool and the
supervisor disables every root skill. The list is no longer a condition.

A reported skill is accepted when its source is plugin, its scope is builtin, its
registry is null, its name is a well-formed `vibe:` name and no name repeats.
Everything else in this record stands: another prefix, a user, global, project
or registry skill, missing provenance and a duplicate remain failures;
`config/read.skillsCount` stays zero; no tool is added to a profile; the names
are reported without prompt bodies.

The names this build has seen are kept, and a name outside them is listed in the
warning after an automatic refresh, beside the settings a new version added or
removed. That warning informs; it does not block.

Basis, read in the source at the Vibe tag v3.1.5 and not run: a fresh session
takes built-in plugins only from the folder inside Vibe's installed package
(`packaged_builtin_plugin_roots` in `vibe/app_server/_plugins.py`), which the pin
manifest hashes, and the `vibe` namespace is reserved for the built-in scope
(`_reserved_namespaces` in `vibe/core/plugins/_native.py`). The other route to
that scope rebuilds a set an earlier resolve of the same server already loaded.
If a later Vibe lets a user or project plugin carry the built-in scope, this
amendment no longer holds and the fixed names return.
