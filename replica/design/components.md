# Component Specs

## Button
- variants: primary, secondary, ghost, danger
- sizes: sm (32px), md (40px), lg (48px)
- states: default, hover, active, focus-visible (2px ring, accent), disabled, loading
- tokens: bg accent / surface / transparent / danger, text on-accent / text, radius md
- used on: all screens (S01-S05)

## Input / PasswordInput
- variants: text, password (with show/hide eye toggle), textarea
- states: default, focus (accent border), error (danger border + message), disabled
- tokens: bg bg, border border-input, text text, radius md
- used on: S01, S03, S04

## CopyField
- variants: link-only, link-with-qr
- states: default, copied (2s confirmation)
- used on: S02, S04

## MessageBubble
- variants: own, other, system, file
- states: sending, sent, decrypted
- used on: S04

## ExpiryBadge
- variants: countdown, views-left, e2ee-shield
- states: active, warning (<5m), expired
- used on: S02, S04

## NicknamePicker
- variants: input + random-dice button
- states: default, focus
- used on: S03
