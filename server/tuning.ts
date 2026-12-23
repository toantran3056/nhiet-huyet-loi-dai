import v8 from 'node:v8';

/**
 * When the engine may optimise a function; results never depend on it. At a match start the shapes of the game objects
 * are still settling, and with the default (3000 calls) V8 compiles the big bot functions ~20 times over and throws the
 * code away again: that took about as much CPU as the game itself. Cheap baseline code first, full optimisation later.
 */
v8.setFlagsFromString('--always-sparkplug');
v8.setFlagsFromString('--invocation-count-for-turbofan=30000');
