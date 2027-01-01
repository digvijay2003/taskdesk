/** Below 32768: from there on Linux gives out ports to every connection and listen(0) of the tests running beside this one. */
export const randomPort = () => 20000 + Math.floor(Math.random() * 12_000);
