# Several BACnet organs with Docker

Each organ runs in its own container, with **its own IP and MAC address on the BACnet network** (Docker `macvlan`
network). Each container therefore has its own BACnet port `47808` and hosts its own BACnet service: organs never
steal each other's device answers, broadcasts (Who-Is / I-Am discovery) included.

Use it when organs must stay independent (different versions, a crash of one must not stop the others). Otherwise the
default **auto mode** without Docker is simpler: see "Several organs on the same machine" in the main README.

## Requirements

-   Docker with the compose plugin, and the right to use it (`docker` group or root).
-   A **wired** network card connected to the BACnet network: `macvlan` does not work over Wi-Fi.
-   One free IP address per organ on the BACnet network, outside the DHCP range.
-   The switch must accept several MAC addresses on the port of this machine (check port security).

## Setup

```bash
cd docker
cp docker-compose.example.yml docker-compose.yml
cp "../.env copy" organ-batiment-a.env
cp "../.env copy" organ-batiment-b.env
```

1. In `docker-compose.yml`, adapt every value marked `À ADAPTER`:
    - `parent`: the wired card connected to the BACnet network (`ip -br addr`);
    - `subnet`, `gateway` (remove the line if the network has none), `ip_range`;
    - each organ's `ipv4_address`, inside `ip_range`.
2. Fill in each `organ-*.env` file (Hub credentials, `ORGAN_NAME` different for each organ, …).
   For a Hub running on this machine, use `HOST=host.docker.internal`.
3. Build and start:

```bash
docker compose up -d --build
docker compose logs -f organ-batiment-a
```

At startup each organ logs `[bacnet service] service BACnet hébergé par cet organ`.

## Notes

-   `LAUNCH_OWN_BACNET_SERVICE=auto` is forced in each container: never point an organ to a service outside its container.
-   The machine itself cannot reach the containers through the `macvlan` network (a Linux limitation); the containers
    reach the Hub through the `hub` bridge network.
-   To add an organ: copy a service block in `docker-compose.yml` with a new name, env file and `ipv4_address`.
-   The `organ-*.env` files contain credentials: they are ignored by git and by the Docker build.
