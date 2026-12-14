'use strict';
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, verify } = require('node:crypto');
const issuer = 'https://clerk.fixture.invalid';
const audience = 'relationships-fixture';
const origin = 'https://app.fixture.invalid';
const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
function makeKey(kid) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, publicKey,
    pem: publicKey.export({ type: 'spki', format: 'pem' }),
    jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
}
function token(signer, { now = Math.floor(Date.now() / 1000), claims = {}, header = {} } = {}) {
  const body = encode({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA', kid: signer.kid, ...header }) + '.' + encode({
    iss: issuer, sub: 'fixture_alice', sid: 'sess_fixture', iat: now - 10, nbf: now - 10,
    exp: now + 120, azp: origin, aud: audience, ...claims,
  });
  return body + '.' + sign('RSA-SHA256', Buffer.from(body), signer.privateKey).toString('base64url');
}
function tamper(jwt) {
  const [head, body, sig] = jwt.split('.');
  const payload = JSON.parse(Buffer.from(body, 'base64url'));
  return [head, encode({ ...payload, sub: 'fixture_tampered' }), sig].join('.');
}
// Strict, independent test oracle. Deliberately NOT a replacement JWT verifier.
// Only the RS256 synthetic fixture domain is modeled; no clock skew or SDK-specific
// compatibility exceptions. The direct SDK suite separately records those exceptions.
function oracle(jwt, trusted, now, expectedAudience = audience, faults = {}) {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return false;
    const [h, p, s] = parts;
    const header = JSON.parse(Buffer.from(h, 'base64url'));
    const claims = JSON.parse(Buffer.from(p, 'base64url'));
    if (header.alg !== 'RS256' || header.typ !== 'JWT' || header.cat !== 'cl_B7d4PD111AAA') return false;
    const keys = faults.firstOnly ? trusted.slice(0, 1) : trusted;
    if (!faults.skipSignature && !keys.some(k => verify('RSA-SHA256', Buffer.from(h + '.' + p), k.publicKey, Buffer.from(s, 'base64url')))) return false;
    if (claims.iss !== issuer || typeof claims.sub !== 'string' || claims.sub.length === 0) return false;
    if (!Number.isFinite(claims.exp) || !Number.isFinite(claims.nbf) || !Number.isFinite(claims.iat)) return false;
    if ((!faults.skipExpiry && claims.exp <= now) || claims.nbf > now || claims.iat > now) return false;
    if (faults.skipAudience || expectedAudience === undefined) return true;
    const list = typeof claims.aud === 'string' ? [claims.aud] : claims.aud;
    if (!Array.isArray(list) || list.length === 0) return false;
    if (!faults.skipAudienceType && !list.every(x => typeof x === 'string')) return false;
    return list.includes(expectedAudience);
  } catch { return false; }
}
// Exhaustive bounded product of signers, trusted key subsets, claim classes,
// signature corruption and time classes. Expected outcomes are specified by
// membership and case labels, independent of the implementation of oracle().
function check() {
  const keys = ['old', 'new', 'foreign'].map(makeKey);
  const now = Math.floor(Date.now() / 1000);
  const audiences = [
    ['match', audience, true], ['array', ['other', audience], true],
    ['wrong', 'other', false], ['mixed', [audience, 7], false],
    ['number', 7, false], ['object', { value: audience }, false],
    ['missing', undefined, false], ['empty', [], false], ['null', null, false],
  ];
  const times = [
    ['valid', {}, true], ['expired', { exp: now - 60 }, false],
    ['future-nbf', { nbf: now + 60 }, false], ['future-iat', { iat: now + 60 }, false],
  ];
  const mutations = { skipSignature: 0, firstOnly: 0, skipExpiry: 0, skipAudience: 0, skipAudienceType: 0 };
  let cases = 0, accepted = 0;
  for (let signer = 0; signer < keys.length; signer++) {
    for (const [, aud, audOk] of audiences) for (const [, time, timeOk] of times) {
      const original = token(keys[signer], { now, claims: { aud, ...time } });
      for (const altered of [false, true]) {
        const jwt = altered ? tamper(original) : original;
        for (let mask = 0; mask < 8; mask++) {
          const trusted = keys.filter((_, i) => mask & (1 << i));
          const expected = Boolean(mask & (1 << signer)) && !altered && audOk && timeOk;
          assert.equal(oracle(jwt, trusted, now), expected, `case ${cases}`);
          cases++; accepted += Number(expected);
          for (const fault of Object.keys(mutations)) {
            if (oracle(jwt, trusted, now, audience, { [fault]: true }) !== expected) mutations[fault]++;
          }
        }
      }
    }
  }
  for (const [fault, count] of Object.entries(mutations)) assert.ok(count > 0, `surviving mutation: ${fault}`);
  return { cases, accepted, rejected: cases - accepted, counterexamples: mutations };
}
module.exports = { issuer, audience, origin, makeKey, token, tamper, oracle, check };
if (require.main === module) console.log(JSON.stringify(check(), null, 2));
