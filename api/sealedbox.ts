import { blake2b } from '@noble/hashes/blake2.js';
import nacl from 'tweetnacl';

/**
 * libsodium `crypto_box_seal`, which is the only format GitHub accepts for
 * Actions secrets (encrypted with the repository public key, readable by the
 * repository private key alone).
 *
 * Format: `ephemeralPublicKey || secretbox(message, nonce, box.before(pk, esk))`
 * where `nonce = BLAKE2b-192(ephemeralPublicKey || recipientPublicKey)`.
 * tweetnacl ships box/secretbox but not sealedbox (and no BLAKE2b), so the
 * composition is done here and cross-checked against libsodium-wrappers.
 */
export function sealToPublicKey(message: Uint8Array, publicKey: Uint8Array): Uint8Array {
  const ephemeral = nacl.box.keyPair();
  const nonce = blake2b(concat(ephemeral.publicKey, publicKey), { dkLen: nacl.secretbox.nonceLength });
  const sharedKey = nacl.box.before(publicKey, ephemeral.secretKey);
  const ciphertext = nacl.secretbox(message, nonce, sharedKey);

  const sealed = new Uint8Array(ephemeral.publicKey.length + ciphertext.length);
  sealed.set(ephemeral.publicKey, 0);
  sealed.set(ciphertext, ephemeral.publicKey.length);
  return sealed;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
