---
"@executioncontrolprotocol/code-sandbox": patch
---

Code mode reports every failure to the agent as an envelope: host faults and internal errors no longer escape as unhandled rejections, thrown non-Error values and syntax errors are described, script errors carry the error name and the top stack frames, and failures add the number of host calls made and the elapsed time.

`ecp.retrieve` calls that the script never awaits are now reported in a `warnings` field of the result.
Host-call rejections are reported in `warnings` even when the script catches them.
