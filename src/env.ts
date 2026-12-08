// Environment setup for proxied networks. Must be imported before any
// gRPC client is constructed: grpc-js reads grpc_proxy at channel creation.
// The egress proxy URL must be credential-free for HTTP/2 to work, and the
// process should be started with NODE_EXTRA_CA_CERTS pointing at the egress
// CA bundle so default TLS verification accepts the proxy's certificates.
if (!process.env.grpc_proxy && process.env.https_proxy) {
    try {
        const u = new URL(process.env.https_proxy);
        u.username = '';
        u.password = '';
        process.env.grpc_proxy = u.toString();
    } catch {
        // leave unset; direct connection
    }
}

export const TESTNET_CAIP2 = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
