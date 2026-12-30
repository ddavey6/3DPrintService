import net from 'node:net';
import tls from 'node:tls';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeVarInt(value) {
  const bytes = [];
  let x = value;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (x > 0);
  return Buffer.from(bytes);
}

function encodeString(str) {
  const buf = Buffer.from(textEncoder.encode(String(str)));
  const len = Buffer.alloc(2);
  len.writeUInt16BE(buf.length, 0);
  return Buffer.concat([len, buf]);
}

function buildPacket(fixedHeaderByte, variableAndPayload) {
  return Buffer.concat([
    Buffer.from([fixedHeaderByte]),
    encodeVarInt(variableAndPayload.length),
    variableAndPayload,
  ]);
}

export function encodeConnect({ clientId, username, password, keepAliveSeconds = 30 }) {
  const protocolName = encodeString('MQTT');
  const protocolLevel = Buffer.from([0x04]); // MQTT 3.1.1
  let connectFlags = 0x02; // Clean session
  if (username !== undefined) connectFlags |= 0x80;
  if (password !== undefined) connectFlags |= 0x40;
  const keepAlive = Buffer.alloc(2);
  keepAlive.writeUInt16BE(keepAliveSeconds, 0);

  const parts = [protocolName, protocolLevel, Buffer.from([connectFlags]), keepAlive, encodeString(clientId)];
  if (username !== undefined) parts.push(encodeString(username));
  if (password !== undefined) parts.push(encodeString(password));
  return buildPacket(0x10, Buffer.concat(parts));
}

export function encodeSubscribe({ packetId = 1, topicFilter, qos = 0 }) {
  const pid = Buffer.alloc(2);
  pid.writeUInt16BE(packetId, 0);
  return buildPacket(0x82, Buffer.concat([pid, encodeString(topicFilter), Buffer.from([qos & 0x03])]));
}

/**
 * Strictly read-only publish encoder for Bambu status dump requests only.
 * Any payload other than a `pushall` request is rejected.
 */
export function encodePublish({ topic, payload, readOnlyCheck = true }) {
  if (readOnlyCheck) {
    let parsed;
    try {
      parsed = JSON.parse(String(payload));
    } catch {
      throw new Error('Blocked non-JSON MQTT publish in read-only client.');
    }
    const isPushAll =
      parsed &&
      typeof parsed === 'object' &&
      parsed.pushing &&
      parsed.pushing.command === 'pushall' &&
      Object.keys(parsed).length === 1;
    if (!isPushAll) {
      throw new Error('Read-only safety guard blocked non-pushall MQTT command.');
    }
  }
  return buildPacket(0x30, Buffer.concat([encodeString(topic), Buffer.from(textEncoder.encode(String(payload)))]));
}

export function encodePingReq() {
  return Buffer.from([0xc0, 0x00]);
}

export function encodeDisconnect() {
  return Buffer.from([0xe0, 0x00]);
}

/**
 * Incrementally decodes MQTT 3.1.1 packets from a TCP/TLS byte Buffer.
 */
export function decodeMqttPackets(buffer) {
  const packets = [];
  let offset = 0;

  while (offset < buffer.length) {
    if (offset + 2 > buffer.length) break;
    const header = buffer[offset];
    const packetType = header >> 4;
    const flags = header & 0x0f;

    let multiplier = 1;
    let remainingLength = 0;
    let pos = offset + 1;
    let doneLength = false;

    while (pos < buffer.length) {
      const encodedByte = buffer[pos++];
      remainingLength += (encodedByte & 0x7f) * multiplier;
      if ((encodedByte & 0x80) === 0) {
        doneLength = true;
        break;
      }
      multiplier *= 128;
      if (multiplier > 128 * 128 * 128) {
        throw new Error('Malformed MQTT remaining length.');
      }
    }

    if (!doneLength) break;
    if (pos + remainingLength > buffer.length) break;

    const body = buffer.subarray(pos, pos + remainingLength);
    offset = pos + remainingLength;

    if (packetType === 2 && body.length >= 2) {
      // CONNACK
      packets.push({ type: 'CONNACK', sessionPresent: Boolean(body[0] & 0x01), returnCode: body[1] });
    } else if (packetType === 3 && body.length >= 2) {
      // PUBLISH
      const topicLen = body.readUInt16BE(0);
      if (2 + topicLen > body.length) continue;
      const topic = textDecoder.decode(body.subarray(2, 2 + topicLen));
      const qos = (flags >> 1) & 0x03;
      const payloadStart = 2 + topicLen + (qos > 0 ? 2 : 0);
      if (payloadStart > body.length) continue;
      const payload = textDecoder.decode(body.subarray(payloadStart));
      packets.push({ type: 'PUBLISH', topic, qos, payload });
    } else if (packetType === 9 && body.length >= 2) {
      packets.push({ type: 'SUBACK', packetId: body.readUInt16BE(0), returnCodes: Array.from(body.subarray(2)) });
    } else if (packetType === 13) {
      packets.push({ type: 'PINGRESP' });
    } else {
      packets.push({ type: 'OTHER', packetType });
    }
  }

  return { packets, remainder: buffer.subarray(offset) };
}

/**
 * Connects strictly read-only to a Bambu Lab printer's local TLS MQTT broker (port 8883).
 * Never sends motion, temperature, print, pause, stop, or cancel commands.
 */
export function connectBambuReadOnly({
  ip,
  serial,
  accessCode,
  port = 8883,
  allowSelfSigned = true,
  requestPushAll = true,
  keepAliveSeconds = 30,
  onReport,
  onConnect,
  onError,
  onClose,
}) {
  if (!ip || !serial || !accessCode) {
    throw new Error('ip, serial, and accessCode are required.');
  }

  const reportTopic = `device/${serial}/report`;
  const requestTopic = `device/${serial}/request`;
  let rxBuffer = Buffer.alloc(0);
  let pingTimer = null;
  let pushAllFallbackTimer = null;
  let pushAllSent = false;
  let closed = false;

  const sendPushAllOnce = () => {
    if (!requestPushAll || pushAllSent || closed || socket.destroyed) return;
    pushAllSent = true;
    if (pushAllFallbackTimer) {
      clearTimeout(pushAllFallbackTimer);
      pushAllFallbackTimer = null;
    }
    const pushAllPayload = JSON.stringify({
      pushing: { sequence_id: '0', command: 'pushall' },
    });
    socket.write(encodePublish({ topic: requestTopic, payload: pushAllPayload }));
  };

  const tlsOptions = {
    host: ip,
    port,
    rejectUnauthorized: !allowSelfSigned,
    ...(net.isIP(ip) === 0 ? { servername: ip } : {}),
  };

  const socket = tls.connect(
    tlsOptions,
    () => {
      const clientId = `cv3dp-ro-${Math.random().toString(16).slice(2, 10)}`;
      socket.write(
        encodeConnect({
          clientId,
          username: 'bblp',
          password: accessCode,
          keepAliveSeconds,
        }),
      );
    },
  );

  const cleanup = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (pushAllFallbackTimer) {
      clearTimeout(pushAllFallbackTimer);
      pushAllFallbackTimer = null;
    }
  };

  socket.on('data', (chunk) => {
    rxBuffer = Buffer.concat([rxBuffer, chunk]);
    let decoded;
    try {
      decoded = decodeMqttPackets(rxBuffer);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
      socket.destroy();
      return;
    }
    rxBuffer = decoded.remainder;

    for (const pkt of decoded.packets) {
      if (pkt.type === 'CONNACK') {
        if (pkt.returnCode !== 0) {
          onError?.(new Error(`MQTT CONNACK refused (code ${pkt.returnCode}). Check serial/access code.`));
          socket.destroy();
          return;
        }
        socket.write(encodeSubscribe({ packetId: 1, topicFilter: reportTopic, qos: 0 }));
        if (requestPushAll) {
          pushAllFallbackTimer = setTimeout(sendPushAllOnce, 1000);
        }
        pingTimer = setInterval(() => {
          if (!closed && !socket.destroyed) socket.write(encodePingReq());
        }, Math.max(10, Math.floor(keepAliveSeconds * 0.75)) * 1000);
        onConnect?.();
      } else if (pkt.type === 'SUBACK') {
        sendPushAllOnce();
      } else if (pkt.type === 'PUBLISH' && pkt.topic === reportTopic) {
        try {
          const parsed = JSON.parse(pkt.payload);
          onReport?.(parsed);
        } catch {
          // Ignore non-JSON frames
        }
      }
    }
  });

  socket.on('error', (err) => {
    onError?.(err);
  });

  socket.on('close', () => {
    closed = true;
    cleanup();
    onClose?.();
  });

  return {
    close() {
      if (closed) return;
      closed = true;
      cleanup();
      try {
        socket.write(encodeDisconnect());
      } catch {
        // ignore write errors during close
      }
      socket.end();
    },
  };
}
