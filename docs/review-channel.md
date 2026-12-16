# Review channel

[Pairing](pairing.md) · [Two-host review pilot](review-pilot.md)

`packages/worker/src/review-channel.ts` encrypts the signed messages of one review transfer between two devices. It adds confidentiality to the [review pilot](review-pilot.md), whose messages are signed but readable. It is pure and offline, uses only `node:crypto`, and has no socket, timer or disk access.

Run the checks with `pnpm exec tsx --test tests/review-channel.test.ts`.

## API

| Function                                     | Result                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------- |
| `generateChannelKey()`                       | `{ privateKey, publicKey }`, a fresh X25519 pair as base64url of the raw 32 bytes |
| `channelPublicKey(privateKey)`               | The matching public key                                                           |
| `sealPacket(key, peer, transferId, message)` | A packet string holding the encrypted `SignedEnvelope`                            |
| `openPacket(key, peer, transferId, packet)`  | The `SignedEnvelope`, or `null`                                                   |

`key` is the local private key, `peer` is the other device's public key and `transferId` is 32 lowercase hex characters chosen at random for the transfer. `sealPacket` throws on a bad key, transfer ID or message, and on a packet over the limit. `openPacket` never throws: every refusal is `null`, with no reason given.

## What the caller must do

- **Authenticate both public keys.** Each device generates a pair per transfer and sends the public key inside the signed device handshake. The channel trusts whatever `peer` it is given. An unauthenticated key gives an attacker in the middle the whole transfer.
- **Verify the envelope.** A packet that opens proves it came from the holder of the peer's channel key. The Ed25519 signature inside is still checked by the review pilot, as before.
- **Refuse replays.** The same packet opens every time it is delivered. The pilot's message numbers and the transfer record decide whether a message is new.
- **Discard the private key when the transfer ends.** Keys are per transfer, so past transfers stay private if a device is later compromised.

## Format

A packet is ASCII text, `hrc1.<nonce>.<body>`, at most 512 KiB.

- `nonce` is 12 random bytes, new for every packet.
- `body` is the AES-256-GCM ciphertext followed by its 16-byte tag.
- The plaintext is the envelope's signature, a newline, then the payload as UTF-8.
- Both parts are canonical base64url, so one packet has one spelling.

The key for each direction comes from HKDF-SHA256 over the X25519 shared secret, with the transfer ID as salt and this text as `info`. The same text is the associated data of every packet:

```
hive/review-channel/v1
<direction>
<sender public key>
<recipient public key>
<transfer ID>
```

`direction` is `low-to-high` when the sender's public key sorts before the recipient's and `high-to-low` otherwise. It restates the order of the two keys, so each of the two directions has its own key.

## What is refused

- **Reflection.** A device opens only with the peer as sender, so a packet it sent does not open when it comes back. A device's own public key is refused as `peer`.
- **Another peer or transfer.** Either one changes both the key and the associated data.
- **Tampering.** Any change to the prefix, nonce, ciphertext or tag, including truncation and extension.
- **Malformed input.** Non-string packets, other prefixes, non-canonical base64url, wrong key or nonce lengths, an all-zero shared secret, transfer IDs that are not 32 lowercase hex characters, and plaintext that is not a signature line followed by valid UTF-8.
- **Oversized packets.** Anything over 512 KiB is refused before any decoding.

## Limits

- The 512 KiB limit leaves about 384 KiB for the payload's UTF-8 bytes. Review-pilot inputs are capped at 32 KiB, so their messages fit with room to spare. A payload at the pilot's 128 KiB character cap fits unless it is mostly three-byte characters.
- A payload must be well-formed text. A lone surrogate is refused on sealing, because encoding would change the signed text.
- Packet length reveals the message length. Nothing is padded.
- Random nonces are safe for the few messages of one transfer. A key is never used across transfers.
