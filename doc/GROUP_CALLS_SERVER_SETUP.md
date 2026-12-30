# The call server for group calls

How to install it, check it, update it, switch it off, and move it: to another
server, or to a cloud such as AWS or Azure.

## In short

| I want to | Command, from the app folder on the Praxis server |
| --- | --- |
| See what an install would do | `sudo bash scripts/group-calls-setup.sh --check` |
| Install it | `sudo bash scripts/group-calls-setup.sh` |
| Put a new version in place | `sudo bash scripts/group-calls-setup.sh --update` |
| Switch group calls off | `sudo bash scripts/group-calls-setup.sh --off` |
| Use one on another machine | `sudo bash scripts/group-calls-setup.sh --at https://calls.example.com` |
| Bring it back to this server | `sudo bash scripts/group-calls-setup.sh --at here` |

Every one of them is safe to run again. None of them deletes anything. Before
changing a file, the script keeps a copy beside it and says where.

## Where it is today

On the **main server**, beside the app, since 30 December 2026. The address people
reach it by is the address of the app itself, so there is no name and no
certificate of its own to look after. Group calls are not offered to anybody until
the feature is switched on.

If the main server is replaced one day, nothing is copied: install it on the new one
([Moving it](#moving-it)).

## What it is

A call between two people goes from one phone to the other. With three or more
that no longer works: each phone would have to send its voice to every other one.
So in a group call each phone sends its voice **once**, to the call server, which
passes it on to the others.

It is LiveKit, an open program, in one container called `praxis_sfu`. It keeps no
recording, no message and no name. It knows a call by its number and a person by
their number, and it forgets both when the call ends. There is nothing in it to
back up: lose the machine, install another, and nothing is missing.

One-to-one calls do not use it. If it stops, they keep working.

## What it needs

| | |
| --- | --- |
| **Two ports open to everyone** | **UDP 7882** and **TCP 7881** (voice and shared screens) |
| Memory | 768 MB at most |
| Processor | Small, but **steady**. See "Choosing a machine" |
| Line | About 0.1 Mbit/s for each voice sent to each listener. Eight people: 6 Mbit/s. A shared screen: 1.5 Mbit/s more for each person watching |

The ports must be open in **two** places: on the server, and in the hosting
company's own firewall if it has one (OVH: Network Firewall; Oracle, AWS: security
list or security group; Azure: network security group).

Port 7880 is for giving orders and stays closed to the outside. Browsers join
through the normal address of the app (443), at `/sfu/rtc`.

## The settings

All in `.env` on the Praxis server. The script writes them.

| Setting | What it says |
| --- | --- |
| `SFU_INTERNAL_URL` | Where Praxis gives its orders. `http://sfu:7880` when it is on the same server |
| `SFU_PUBLIC_URL` | Where people's apps join. **Empty** when it is on the same server |
| `SFU_API_KEY`, `SFU_API_SECRET` | The key pair. Empty means there are no group calls at all |
| `SFU_NODE_IP` | The public address of the machine it runs on |
| `GROUP_CALL_MAX_PEOPLE`, `GROUP_CALL_MAX_LIVE` | People in one call (8), and calls at once (20) |

**Where it runs is the first two settings and nothing else.** No code changes when
it moves.

## Installing it

1. Deploy the code first, so that `docker-compose.yml` has the `sfu` service.
2. Look: `sudo bash scripts/group-calls-setup.sh --check`
3. Install: `sudo bash scripts/group-calls-setup.sh`
4. Open UDP 7882 and TCP 7881 in the hosting company's firewall, if it has one.
5. Prove it, as in the next section.

What step 3 does, in this order: makes the key pair, raises the sound buffer of the
machine (below), starts the container, adds one line to each nginx site of the app, restarts the app's own servers one after the
other (no page is lost), and raises the speed limit of the call relay once nobody
is on a call.

If nginx does not accept its line, every site file is put back as it was and
nginx is not reloaded.

Group calls stay invisible to everyone until the **Group Calls** feature is
switched on for an organisation in the console.

**The sound buffer.** Linux keeps about 0.2 MB of sound waiting for a program. Many
voices at once fill that in a tenth of a second, and a shared machine sometimes loses
its processor for longer; what does not fit is lost. LiveKit asks for 5 MB. The script
allows it with one line in `/etc/sysctl.d/60-praxis-group-calls.conf`, for the whole
machine: a container cannot have a setting of its own. To undo it, delete that file
and restart the machine.

## Proving it works

- **From a phone or an office:** Smart Comms, Setup, **Test Calls**. The line
  "Group calls" enters a room alone and says which way the sound went: UDP (best),
  TCP, or the relay (for networks that block everything else).
- **From the server:**
  `docker compose exec -T api node scripts/group-calls-server.js check`
  answers "yes: the call server answers".
- **Every day at 10:00** the console's call check opens a room and closes it. It is
  the line "Group call server".

## Updating it

A normal deploy never touches it, so a deploy never cuts a group call. A new
version is a change of the version line in `docker-compose.yml` **and** in
`docker/sfu/own-server/docker-compose.yml` (a test holds the two together). Then:

`sudo bash scripts/group-calls-setup.sh --update`

It holds new group calls back, waits for the ones in progress to finish (45 minutes
at most), replaces the container and lets calls start again. If people are still
talking after 45 minutes it changes nothing and says so.

## When it is down

The platform team is told after three minutes. People see "Group calls are not
available right now. One-to-one calls work."

1. **Is it running?** `docker ps --filter name=praxis_sfu`
2. **What does it say?** `docker compose --profile group-calls logs --tail 50 sfu`
3. **Start it again:** `docker compose --profile group-calls up -d --no-deps sfu`
4. **Does Praxis reach it?** the `check` command above. If it says it "refuses our
   key pair", the pair in `.env` is not the one the container started with: run
   the install again, it brings them back together.
5. **It answers, but nobody hears anything:** the two ports. Test Calls says "This
   network lets the call server answer but does not let sound through to it". When
   it says so from **every** network, it is the hosting company's firewall, or
   `SFU_NODE_IP` is not the machine's public address.

To stop offering group calls while you look: `--off`. One-to-one calls are not
touched.

## Choosing a machine

Voice is sent on fifty times a second. A machine that is slow for a moment makes
every voice in the call break up for that moment. So, in this order:

1. **Steady.** On a shared machine the hosting company lends the same processor to
   several clients. The time it takes back is called "steal" (`st` in `top`). Under
   1 % is good. Several per cent, or bursts of 20 %, will be heard.
2. **Near.** Measure it from where people really are, rather than trusting the map:
   a cable often makes Europe nearer to Douala and Lagos than a data centre in
   Africa is.
3. **Big enough.** Two processors and 2 GB carry this many calls with room to
   spare.

## Moving it

### The whole of Praxis moves to a new server

The call server moves with it, and nothing of the old one is needed:

1. Move the app as usual (`doc/DEPLOYMENT.md`), `.env` included.
2. In the `.env` of the **new** server, empty `SFU_NODE_IP`: it is the address of
   the old machine.
3. Run the install on the new server. It finds the new address by itself. If it
   finds the wrong one, give it: `--node-ip 203.0.113.7`.
4. Open the two ports at the new hosting company, and prove it.

### On a machine of its own

For another server, AWS or Azure. The folder `docker/sfu/own-server` holds all of
it, for x86 and ARM machines alike.

**On the new machine:**

1. Give it a name, such as `calls.example.com`: a DNS record that points straight at
   it. With Cloudflare, "DNS only" (grey cloud): voice does not pass through their
   proxy.
2. Open **TCP 80, TCP 443, TCP 7881 and UDP 7882**.
3. Install Docker. Copy there the folder `docker/sfu/own-server` and the file
   `docker/sfu/livekit.yaml`, side by side in one folder.
4. Raise its sound buffer (why: "Installing it"):
   `echo 'net.core.rmem_max = 5000000' | sudo tee /etc/sysctl.d/60-praxis-group-calls.conf`
   then `sudo sysctl --system`.
5. Copy `.env.example` to `.env` and fill it in. The key pair is the one in the
   `.env` of Praxis. `PRAXIS_SERVER_IPS` is the public address of the Praxis server,
   and of the server that stands in for it: nobody else may give orders.
6. `docker compose up -d`. It fetches its own certificate for the name.

**Then, on the Praxis server:**

`sudo bash scripts/group-calls-setup.sh --at https://calls.example.com`

It waits until no group call is in progress, points Praxis at the new machine and
checks that it takes orders. **If it does not, everything goes back as it was**, and
the message says what to look at. The old container keeps running until you stop it,
so going back is one command: `--at here`.

If Praxis has no key pair yet, make one first and write the same pair in both `.env`
files: any short name for `SFU_API_KEY`, and for `SFU_API_SECRET` what
`openssl rand -hex 32` prints.

**Updating it there:**

1. On the Praxis server: `docker compose exec -T api node scripts/group-calls-server.js pause`
2. The same with `rooms`, until it says 0.
3. On the machine: `docker compose pull && docker compose up -d`
4. On the Praxis server, the same with `resume`.

### On AWS

- **EC2**, one instance. Take a family with a **fixed** processor (c7i, c7g, c8g).
  Not a T family (t3, t4g): those are lent processor time and slow down when it is
  used up.
- An **Elastic IP** on the instance. It is `SFU_NODE_IP`.
- A **security group** with the four ports above.
- Then "On a machine of its own".

### On Azure

- **A virtual machine**, one. Take the F or D family. Not the B family, for the same
  reason as AWS's T family.
- A **static** public IP address. It is `SFU_NODE_IP`.
- A **network security group** with the four ports above.
- Then "On a machine of its own".

### On either cloud

- Not in a container service (Fargate, App Service, Container Apps) and not behind a
  web load balancer (ALB, Application Gateway, Front Door): voice needs a UDP port on
  a fixed public address, and those do not give one.
- If **all** of Praxis goes to the cloud on one machine, follow "The whole of Praxis
  moves" instead: the script asks the outside world for the public address when the
  machine only knows its private one.
- Clouds charge for what goes **out**. One hour of a call with eight people is about
  2.5 GB of voice; a shared screen adds about 5 GB an hour.

### On the ops server

Worked out from its configuration, not tried yet. It has its own web front already
(Caddy, `ops-server/edge`), which holds ports 80 and 443, so the `web` part of
`docker/sfu/own-server` must not run there:

1. Raise the sound buffer as above. Start only the call server
   (`docker compose up -d sfu`) and join its container to the `edge` network.
2. Copy the block of `docker/sfu/own-server/Caddyfile` for the name into
   `ops-server/edge/conf`, with the log rule at its top.
3. Open UDP 7882 and TCP 7881 in the cloud's security list **and** on the machine.
4. Then the `--at` command on the Praxis server.

What it changes: the ops server also stands in for the main server. A call server on
it keeps group calls alive when the main server is lost, and loses them when the ops
server is.

## When the standby takes over

- The call server is **on the main server**: it is lost with it. The standby offers
  one-to-one calls only and says nothing about group calls. They come back by
  themselves with the main server.
- The call server is **on a machine of its own**: it answers the standby too, as long
  as the standby's address is in `PRAXIS_SERVER_IPS`.

## For engineers

- One file speaks to it: `src/modules/smartcomm/smartcomm.room.service.js`. Its header
  lists the traps of LiveKit it closes. Design:
  `doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md`, §3.2 and §3.3.
- It sits on a Docker network of its own with the app's servers. Postgres and Redis
  are not on it.
- A pass travels in the address when a browser joins, so no web server may write that
  address down. `ops/nginx/praxis-group-calls.conf` and the `Caddyfile` both see to
  it. A new way in must too.
- The browser is always given our own list of helper servers, empty or our relay.
  Left alone, LiveKit's library asks Google's and Twilio's.
