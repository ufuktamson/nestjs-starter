// Preloaded with `node --import` before the application, so that instrumentation can hook modules
// as they load. Optional integrations register themselves here.
import './integrations/telemetry/register.js'; // @module telemetry
