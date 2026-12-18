// The kit's first import (kit/bin/dreamshift, kit/bin/taskdesk): every TASKDESK_* variable also as DREAMSHIFT_* before
// any module reads one (envalias.cjs says which value wins). A module of its own because imports run in order.
import { mirrorEnv } from './envalias.cjs'

mirrorEnv()
