export type RangeKind = 'machine' | 'network' | 'special' | 'nofetch';
/** The one table of addresses that are this machine, a network behind it, or no public host: [first, prefix length, kind]. */
export type AddressRange = readonly [string, number, RangeKind] | readonly [string, number, RangeKind, 'direct'];
export const ADDRESS_RANGES: { v4: ReadonlyArray<AddressRange>; v6: ReadonlyArray<AddressRange> };
/** Whether a host (as in a URL: IPv6 in brackets or not, any case, a trailing dot) is this machine itself. */
export function isThisMachine(host: string): boolean;
/** Whether a host (as in a URL) is this machine or on a network behind it. */
export function isLocalNetwork(host: string): boolean;
/** localhost, 127.0.0.1 or ::1 exactly as written: where a key goes to the address. */
export function isLoopbackName(host: string): boolean;
/** Whether the server browser reaches a host without its exit (the narrower rule: no link-local, no IPv6 networks). */
export function staysDirect(host: string): boolean;
/** staysDirect as a function `isLocal(host)` of a PAC script. */
export function localPacFunction(): string;
