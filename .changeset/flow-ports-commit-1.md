---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/engine": minor
"@executioncontrolprotocol/app": minor
---

Drop `if.as` and `parallel` pass-through (`as`, `accepts`, `input`). Side nodes read source
outputs directly; loop and step `as` unchanged. Retired properties are schema rejections with
`ECP_MANIFEST_INVALID` and a suggestion to read the source output.