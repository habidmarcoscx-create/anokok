import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createApp } from "../server/index.ts";

async function deriveSecretsNode(password, saltB64) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const padded = saltB64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((saltB64.length + 3) % 4);
  const saltBytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: 100_000, hash: "SHA-256" },
    keyMaterial,
    512
  );
  const all = new Uint8Array(bits);
  const encKey = await crypto.subtle.importKey(
    "raw",
    all.slice(0, 32),
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const authVerifier = Buffer.from(all.slice(32, 64)).toString("base64url");
  return { encKey, authVerifier };
}

async function encryptNode(key, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(text)
  );
  return {
    ciphertext: Buffer.from(cipher).toString("base64url"),
    iv: Buffer.from(iv).toString("base64url"),
  };
}

async function decryptNode(key, ciphertext, ivB64) {
  const iv = Buffer.from(ivB64, "base64url");
  const data = Buffer.from(ciphertext, "base64url");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new TextDecoder().decode(plain);
}

test("Full E2EE chat room, WebSocket broadcast, burn, and one-time secret lifecycle", async () => {
  const { server, db } = createApp(":memory:");
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  try {
    // 1. Healthcheck
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);

    // 2. Create E2EE chat room
    const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
    const password = "SuperSecretRoomPass!2026";
    const { encKey, authVerifier } = await deriveSecretsNode(password, salt);

    const createRes = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "chat",
        salt,
        authVerifier,
        expiresInMinutes: 60,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.id);
    assert.ok(created.creatorToken);

    // 3. Wrong password returns 401
    const badUnlock = await fetch(`${baseUrl}/api/rooms/${created.id}/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ authVerifier: "wrong-verifier-value" }),
    });
    assert.equal(badUnlock.status, 401);

    // 4. Correct password unlocks room
    const goodUnlock = await fetch(`${baseUrl}/api/rooms/${created.id}/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ authVerifier }),
    });
    assert.equal(goodUnlock.status, 200);

    // 5. Connect two WebSocket clients and exchange an E2EE message
    const ws1 = new WebSocket(`${wsBaseUrl}/ws?roomId=${created.id}`);
    const ws2 = new WebSocket(`${wsBaseUrl}/ws?roomId=${created.id}`);

    await Promise.all([
      new Promise((res) => ws1.once("open", res)),
      new Promise((res) => ws2.once("open", res)),
    ]);

    ws1.send(JSON.stringify({ type: "auth", authVerifier }));
    ws2.send(JSON.stringify({ type: "auth", authVerifier }));

    await Promise.all([
      new Promise((res) =>
        ws1.on("message", (d) => {
          if (JSON.parse(d.toString()).type === "authed") res();
        })
      ),
      new Promise((res) =>
        ws2.on("message", (d) => {
          if (JSON.parse(d.toString()).type === "authed") res();
        })
      ),
    ]);

    const secretText = "Hola desde el chat cifrado E2EE!";
    const encBody = await encryptNode(encKey, secretText);
    const encSender = await encryptNode(encKey, "ZorroArtico-11");

    const receivedByWs2 = new Promise((resolve) => {
      ws2.on("message", (raw) => {
        const parsed = JSON.parse(raw.toString());
        if (parsed.type === "message") resolve(parsed.message);
      });
    });

    ws1.send(
      JSON.stringify({
        type: "message",
        msgType: "text",
        ciphertext: encBody.ciphertext,
        iv: encBody.iv,
        senderCipher: encSender.ciphertext,
        senderIv: encSender.iv,
      })
    );

    const msgRow = await receivedByWs2;
    assert.notEqual(msgRow.ciphertext, secretText);
    const decryptedText = await decryptNode(encKey, msgRow.ciphertext, msgRow.iv);
    assert.equal(decryptedText, secretText);

    // 6. Burn room by creator
    const burnRes = await fetch(`${baseUrl}/api/rooms/${created.id}`, {
      method: "DELETE",
      headers: { "x-creator-token": created.creatorToken },
    });
    assert.equal(burnRes.status, 200);

    const metaAfterBurn = await fetch(`${baseUrl}/api/rooms/${created.id}/meta`);
    assert.equal(metaAfterBurn.status, 404);

    ws1.close();
    ws2.close();

    // 7. One-time secret message (burn after reading)
    const secretSalt = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
    const secretDer = await deriveSecretsNode("clave-unica", secretSalt);
    const encNote = await encryptNode(secretDer.encKey, "Código secreto: 998877");
    const encAuthor = await encryptNode(secretDer.encKey, "Anónimo");

    const secCreate = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "secret",
        salt: secretSalt,
        authVerifier: secretDer.authVerifier,
        expiresInMinutes: 60,
        maxViews: 1,
        initialMessage: {
          ciphertext: encNote.ciphertext,
          iv: encNote.iv,
          senderCipher: encAuthor.ciphertext,
          senderIv: encAuthor.iv,
        },
      }),
    });
    assert.equal(secCreate.status, 201);
    const secCreated = await secCreate.json();

    // First read succeeds and burns it
    const firstRead = await fetch(`${baseUrl}/api/rooms/${secCreated.id}/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ authVerifier: secretDer.authVerifier }),
    });
    assert.equal(firstRead.status, 200);
    const firstData = await firstRead.json();
    assert.equal(firstData.burnedAfterRead, true);
    const decNote = await decryptNode(
      secretDer.encKey,
      firstData.messages[0].ciphertext,
      firstData.messages[0].iv
    );
    assert.equal(decNote, "Código secreto: 998877");

    // Second read returns 404
    const secondRead = await fetch(`${baseUrl}/api/rooms/${secCreated.id}/meta`);
    assert.equal(secondRead.status, 404);
  } finally {
    db.close();
    server.close();
  }
});
