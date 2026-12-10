const fs = require('fs');
const path = require('path');

const restartDirectory = path.join(__dirname, '..', 'tmp');
const restartFile = path.join(restartDirectory, 'restart.txt');
const restartMarker = new Date().toISOString();

fs.mkdirSync(restartDirectory, { recursive: true });
fs.writeFileSync(restartFile, `${restartMarker}\n`);

const writtenMarker = fs.readFileSync(restartFile, 'utf8').trim();
if (writtenMarker !== restartMarker) {
  throw new Error(`Failed to verify restart marker at ${restartFile}`);
}

const modifiedAt = fs.statSync(restartFile).mtime.toISOString();
console.log(`Restart marker updated: ${restartFile}`);
console.log(`Marker: ${writtenMarker}; modified: ${modifiedAt}`);
console.log('LiteSpeed/Passenger applies the restart later; this does not confirm activation.');
