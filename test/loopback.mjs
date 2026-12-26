// Preloaded in the CLI and its workers. Preserve SDK URLs, headers and bodies
// until Node's transport, then send both HTTPS and WSS to the same HTTP fixture.
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { syncBuiltinESMExports } from "node:module";

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options.host !== "127.0.0.1")
    throw new Error("Non-loopback connection blocked");
  return connect.apply(this, args);
};
https.request = (options, callback) =>
  http.request(
    {
      ...options,
      protocol: "http:",
      hostname: "127.0.0.1",
      host: "127.0.0.1",
      headers: { ...options.headers, host: options.hostname || options.host },
      port: Number(process.env.MOCK_PORT),
      agent: false,
      createConnection: undefined,
      _defaultAgent: http.globalAgent,
    },
    callback,
  );
syncBuiltinESMExports();
