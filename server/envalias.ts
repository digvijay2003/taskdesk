// The very first import of the service (index.ts): every TASKDESK_* variable also as DREAMSHIFT_* (the product is being
// renamed; kit/lib/envalias.cjs says which value wins). It runs before any module reads the environment, so the code
// keeps reading TASKDESK_* and a person may set either name; sessions and terminals get both (env.ts cleanEnv).
import { mirrorEnv } from '../kit/lib/envalias.cjs';

const both = mirrorEnv();
if (both.length) console.warn(`Both TASKDESK_ and DREAMSHIFT_ are set with different values for ${both.join(', ')}: the DREAMSHIFT_ values are used`);
