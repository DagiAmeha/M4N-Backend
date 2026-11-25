import { validateProductionEnvironment, prepareUploadDirectories } from "./config/production.js";

try {
  validateProductionEnvironment();
  await prepareUploadDirectories();
  await import("./config/firebase.js");
  console.log("Production settings, Firebase credential loading, and upload directory permissions passed.");
  console.log("MongoDB reachability, Chapa checkout, and public HTTPS routing still require live checks.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Production check failed");
  process.exitCode = 1;
}
