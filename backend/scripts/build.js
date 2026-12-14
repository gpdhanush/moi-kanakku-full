const fs = require("node:fs");
const path = require("node:path");

const backendRoot = path.resolve(__dirname, "..");
const distDirectory = path.join(backendRoot, "dist");

fs.rmSync(distDirectory, { recursive: true, force: true });
fs.mkdirSync(distDirectory, { recursive: true });

for (const entry of ["app.js", "src", "assets"]) {
  fs.cpSync(
    path.join(backendRoot, entry),
    path.join(distDirectory, entry),
    { recursive: true },
  );
}

console.log(`Backend build created at ${distDirectory}`);
