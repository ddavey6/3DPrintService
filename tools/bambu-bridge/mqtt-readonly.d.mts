export interface DecodedMqttPacket {
  type: number;
  flags: number;
  topic?: string;
  payload?: Buffer;
  returnCode?: number;
  packetId?: number;
}

export function encodeConnect(params: {
  clientId: string;
  username: string;
  password: string;
  keepAliveSeconds?: number;
}): Buffer;

export function encodeSubscribe(params: {
  packetId?: number;
  topicFilter: string;
  qos?: number;
}): Buffer;

export function encodePublish(params: {
  topic: string;
  payload: string | Buffer | Record<string, unknown>;
  readOnlyCheck?: boolean;
}): Buffer;

export function encodePingReq(): Buffer;
export function encodeDisconnect(): Buffer;

export function decodeMqttPackets(buffer: Buffer): {
  packets: DecodedMqttPacket[];
  remainder: Buffer;
};

export function connectBambuReadOnly(options: {
  ip: string;
  port?: number;
  serial: string;
  accessCode: string;
  rejectUnauthorized?: boolean;
  connectTimeoutMs?: number;
  keepAliveSeconds?: number;
  onConnect?: () => void;
  onReport?: (report: Record<string, unknown>) => void;
  onError?: (err: Error) => void;
  onClose?: () => void;
}): {
  requestPushAll: () => void;
  close: () => void;
};
