import { setAutoPotionEnabled } from '../combat';
import { setForcedProcs } from '../procs';

// Legacy tests assert exact damage/HP: disable procs and auto-potion by default.
// New proc / auto-potion tests re-enable them explicitly (setForcedProcs(null), setAutoPotionEnabled(true)).
setForcedProcs([]);
setAutoPotionEnabled(false);
