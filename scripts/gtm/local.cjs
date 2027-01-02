// Installed only in synthetic child processes, including both Next servers.
const net = require("node:net");
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const raw = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host =
    typeof raw === "object"
      ? raw.host
      : typeof args[1] === "string"
        ? args[1]
        : undefined;
  if (host && !["127.0.0.1", "::1", "localhost"].includes(host))
    throw Error("GTM fixture prohibits non-loopback network access");
  return connect.apply(this, args);
};
