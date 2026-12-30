# spinal-organ-bacnet

BACnet connector for the SpinalCom ecosystem (BOS). This organ provides:

-   BACnet device discovery,
-   property and value reading,
-   supervision and monitoring,
-   control through BACnet-related services.

This project relies on the local BACnet library [lib/bacstack](lib/bacstack/README.md).

## Prerequisites

-   Node.js 18+ recommended
-   npm
-   access to a SpinalCom Hub
-   BACnet-compatible viewer plugin (e.g. `spinal-env-viewer-plugin-bacnet-manager`)

## Installation

```bash
npm install
```

## Configuration

Configuration is done through environment variables (not via `config.json5` in the current codebase).

Required variables:

-   `ORGAN_NAME`: organ name
-   `USER_ID`: Hub user ID
-   `PASSWORD`: Hub password
-   `PROTOCOL`: Hub connection protocol (`http` or `https`)
-   `HOST`: Hub address
-   `PORT`: Hub port
-   `ORGAN_FOLDER_PATH`: path to the organ folder in the graph

Optional variables:

-   `LAUNCH_OWN_BACNET_SERVICE`: empty / `auto` (default): the first organ started on the machine hosts the BACnet service, the others connect to it; `false` / `client`: always connect to a separately installed `spinal-bacnet-service`. See [Several organs on the same machine](#several-organs-on-the-same-machine)
-   `BACNET_SERVICE_TAKEOVER_DELAY_MS`: auto mode, delay before taking over the service of a stopped host organ (default: `5000`)
-   `BACNET_UNANSWERED_PROBE_MS`: delay between two Who-Is sent to the IP addresses of a unicast discovery that did not answer and that the integrator chose to watch from the Studio (default: `300000`, 5 min; `0` = never probe again)
-   `BACNET_SERVICE_PORT`: BACnet service port (default: `47810`)
-   `BACNET_SERVICE_AUTH`: `warn` (default), `required` or `off`. See [Access to the BACnet service](#access-to-the-bacnet-service)
-   `BACNET_SERVICE_KEY_FILE`: key file shared by several accounts (default: `~/.spinalcom/bacnet-service.key`, created automatically)
-   `BACNET_SERVICE_KEY`: the key itself, last resort when no file can be shared (32 characters at least)
-   `CLEAR_ORGAN_IF_NOT_COMPATIBLE`: `1`/`true` to reset the organ when data is incompatible
-   `ADD_INDICATORS`: `1`/`true` to enable communication indicator controlpoints and history (disabled by default)
-   `ADD_PING_INDICATORS`: `1`/`true` to enable ICMP ping, its controlpoints, and history (disabled by default)
-   `INDICATORS_CONTEXT_NAME`: graph context name used for communication indicator and ping controlpoints (required to initialize controlpoints)
-   `DEVICE_PING_INTERVAL_SECONDS`: interval between ICMP pings for each discovered device in seconds (default: `60`)
-   `DEBUG_LOGS`: `1`/`true` to enable informational and debug logs from the organ (disabled by default; errors remain visible)

Example:

```bash
export ORGAN_NAME="spinal-organ-bacnet"
export USER_ID="my_user"
export PASSWORD="my_password"
export PROTOCOL="https"
export HOST="my-spinal-hub.domain.tld"
export PORT="443"
export ORGAN_FOLDER_PATH="/organs"

export LAUNCH_OWN_BACNET_SERVICE="true"
export BACNET_SERVICE_PORT="47810"
export ADD_INDICATORS="true"
export ADD_PING_INDICATORS="true"
export DEVICE_PING_INTERVAL_SECONDS="60"
```

## Scripts

-   `npm run build`: compile TypeScript to `dist/`
-   `npm run start`: build then start the organ (`node dist/index.js`)
-   `npm run pm2`: build then start with PM2 using [ecosystem.config.js](ecosystem.config.js)

## Run

### Local start

```bash
npm run start
```

### Start with PM2

```bash
npm run pm2
```

### Several organs on the same machine

Only one program per machine may use the BACnet port (UDP `47808`). Many devices always answer on `47808`, whatever port
the request came from; when two programs open it, the system hands each answer to only one of them and the other one's
reads fail with `ERR_TIMEOUT`. Changing `BACNET_PORT` does not help with those devices.

**Auto mode (default, nothing to install).** The BACnet service listens to the organs on a local TCP port
(`BACNET_SERVICE_PORT`, `47810`), which only one program can open: it acts as a lock.

-   The first organ started hosts the service; the next ones connect to it (`[bacnet service] …` line at startup).
-   If the host organ stops, the others lose the connection; after `BACNET_SERVICE_TAKEOVER_DELAY_MS` (5 s) one of them
    takes the service over, the others reconnect to it, and every organ subscribes its COV points again.
-   A separately installed `spinal-bacnet-service` keeps priority: it already holds the port.
-   All organs must use the same `BACNET_SERVICE_PORT` and a different `ORGAN_NAME`.
-   Limits: the host organ carries the BACnet traffic of all organs; the service version is the host organ's one;
    a write in progress during a takeover fails.

**Separately installed service.** Run one `spinal-bacnet-service` (for example with PM2) and set
`LAUNCH_OWN_BACNET_SERVICE=false` in every organ. Recommended while developing the service: in auto mode, an organ may
take the port while the service restarts (`npm run build`), and the service then refuses to start.

**Docker (one IP address per container).** Each container has its own address on the BACnet network, so each one can
run its own service: see [docker/README.md](docker/README.md).

The service keeps one queue per organ, cancels an organ's pending requests when it disconnects, and shares COV
subscriptions: an organ that unsubscribes or disconnects does not stop the notifications of the others. Its limits
(`BACNET_SERVICE_MAX_CONCURRENT`, …) apply to all organs together. The service logs an `[ATTENTION]` message when
another program also opens its BACnet port.

### Access to the BACnet service

The service only listens on `127.0.0.1`, but any local program could connect to it and write to the devices. The organs
and the service now prove to each other that they hold the same key; the key itself is never sent.

**Same Linux account (usual case): nothing to configure.** The first program started creates
`~/.spinalcom/bacnet-service.key`, readable by this account only; the others read it.

**Different accounts** (for example some organs run by `root`): create one key file readable by a common group, and set
`BACNET_SERVICE_KEY_FILE=/etc/spinalcom/bacnet-service.key` for the service and every organ:

```bash
sudo install -d -m 750 -g <group> /etc/spinalcom
openssl rand -hex 32 | sudo install -m 640 -g <group> /dev/stdin /etc/spinalcom/bacnet-service.key
```

**Docker:** each container has its own service and its own key, nothing to configure.

`BACNET_SERVICE_AUTH`, to be set to the same value for the service and every organ:

-   `warn` (default): nothing is refused; programs without the key are reported by `[service auth]` lines in the logs.
-   `required`: programs without the key are refused. Use it once the service and all organs are up to date and no
    `[service auth]` warning is left. An older organ gets an "accès refusé" error; an organ that finds an older service stops.
-   `off`: no check.

To change the key: delete the file, then restart the service and the organs.

This does not protect against a program run by the same account (it can read the key), nor the devices themselves:
BACnet/IP has no authentication, so keep them on a dedicated network or behind a firewall.

## Operation

-   **Shutdown**: on `SIGINT` / `SIGTERM` (PM2, Ctrl+C) the organ cancels its COV subscriptions, then stops. A startup
    error ends the process after 10 s so that PM2 restarts it.
-   **Command log**: the last 300 commands are kept in the organ model (`commandLog`). The user name is declared by the
    Studio; it is an operating trace, not proof of identity.
-   **Event log**: alarms appearing / disappearing and devices lost (3 consecutive failed reads) / back are written to the
    organ log (`[événement]` lines, even without `DEBUG_LOGS`) and kept in the organ model (`eventLog`, last 300). Only
    monitored points are seen, while the organ is running; a device monitored by COV only is not tracked for loss.
-   **Temporary commands**: the organ releases the priority when the delay expires (`timedReleases`, resumed after a
    restart), only if the priority still holds the written value.
-   **History deadband**: `historyDeadband` on a device listener (`"0.5"` or `"2%"`), "on change" history, analog values.
-   **Health**: read on demand from the Organ tab of the Studio assistant.

## Main structure

-   [src/index.ts](src/index.ts): entry point, Hub connection, service initialization
-   [src/config.ts](src/config.ts): environment variable validation and loading
-   [src/modules/](src/modules/): business logic (discover, devices, monitoring, COV, pilot)
-   [src/utilities/](src/utilities/): BACnet/Spinal utility functions
-   [lib/bacstack/](lib/bacstack/): embedded BACnet implementation

## Data organization (simplified view)

-   Graph
-   Network
-   NetworkVirtual
-   Device
-   GroupEndpoint / Endpoint

## Notes

### Device communication indicators

When `ADD_INDICATORS` is enabled, each `SpinalDevice` exposes a read-only snapshot through
`device.indicators.fetchCurrentIndicators()` or
`device.getCommunicationIndicators()`. The organ projects the indicators into
the device graph under a dedicated `hasControlPoints` relation. The profile
group and endpoints are created once and updated in place; ordinary BACnet
endpoint groups and values are not changed.

The graph exposes only the communication status, last successful response
date, response time p50, success and failure rates, and successful and failed
point counts. These metrics describe the latest read cycle: rates and counts
use that cycle's requested BACnet points as their denominator, and response
time is the median latency of its successful points. Counts and rates are
replaced on every request (zero successes on a complete request failure).
Status is `stopped` when supervision is disabled, `unknown` before the first
read cycle, `online` after a complete read cycle, `degraded` after a partial or
failed cycle, and `offline` after three consecutive failed cycles.

With `ADD_INDICATORS` enabled, at each read cycle all available controlpoint values are inserted into their
TimeSeries with the same timestamp. The last response date is stored as a Unix
timestamp in milliseconds. Status history uses numeric values: `0` stopped,
`1` unknown, `2` online, `3` degraded, and `4` offline. COV notifications
refresh the current values without adding duplicate time-series samples.

The controlpoint groups, profile metadata, endpoint definitions, and history conversions are configured in [ControlPointProfiles.ts](src/indicators/ControlPointProfiles.ts). Each endpoint selects a property from the communication indicator snapshot and a `timeSeriesFormat` (`status`, `date`, `number`, or `none`).

When `ADD_PING_INDICATORS` is enabled, every discovered device is ICMP-pinged immediately and then at the interval configured by `DEVICE_PING_INTERVAL_SECONDS`, independently of BACnet supervision and `ADD_INDICATORS`. The organ sends each ping request to the BACnet service over IPC, and the service returns reachability and response time to the organ. The "BACnet device ping" controlpoint profile shows the ping status, last check time, and response time.

The communication and ping profiles are enabled independently. When either option is disabled, its existing group, endpoints, current values, and histories are left untouched: the organ neither updates nor removes them. A disabled ping profile also prevents ICMP requests from being started.

While indicators are enabled, the organ logs a metrics snapshot immediately
and then every 60 seconds; it logs one final snapshot when monitoring stops.
The BACnet service must expose `_getChildrenNewValueWithMetrics` for retry,
timeout, and error-category telemetry. With indicators disabled, the organ
uses the regular BACnet read method and does not create or update indicator
controlpoints or their TimeSeries.

COV active counts are based on successful subscription acknowledgements, and
failed renewals are counted when the service retries subscriptions after a
client reset. Subscriptions currently use an indefinite lifetime and the
service has no expiry notification, so `cov.expirations` is `null` and
`cov.expirationTrackingAvailable` is `false`.

-   The [index.js](index.js) file loads compiled artifacts from `dist/`.
-   If you modify TypeScript code in `src/`, run at least `npm run build` again.
