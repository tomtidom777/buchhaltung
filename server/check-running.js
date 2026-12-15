// Von start.bat aufgerufen: Exit-Code 1, wenn auf dem Port schon etwas läuft.
import net from 'node:net';

const socket = net.connect({ host: '127.0.0.1', port: Number(process.argv[2]) || 3100 });
socket.setTimeout(1500, () => process.exit(0));
socket.on('connect', () => process.exit(1));
socket.on('error', () => process.exit(0));
