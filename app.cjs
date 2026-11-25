// Passenger loads CommonJS entry points. The application itself uses ES modules.
process.chdir(__dirname);
import('./dist/server.js').catch((error) => {
  console.error('Backend startup failed:', error.message);
  process.exit(1);
});
