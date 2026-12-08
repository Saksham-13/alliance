# **Product Requirements Document (PRD): Alliance (Asynchronous Social-Deduction Wargame)**

# **1\. Product Overview**

* **Product Name:** Alliance (Working Title)  
* **Genre:** Asynchronous, real-time-resolution multiplayer strategy and social-deduction wargame (inspired by Tank Turn Tactics).  
* **Target Audience:** Friend groups, Discord communities, and gaming clubs (8 to 16 players per match) competing across campaigns lasting 1 to 3 weeks.  
* **Core Value Proposition:** A low-friction, browser-based game client that manages spatial board state, strict Fog of War, and atomic real-time action resolution while channeling all diplomatic negotiations, informal alliances, and strategic betrayals into external communication channels (such as Discord, WhatsApp, and private messaging).

# **2\. Identity, Authentication & Multi-Room Architecture**

## **2.1 Multi-Room & Multi-Match Isolation**

* **Room Structure:** The platform powers concurrent, isolated matches hosted on a single server cluster. Each room contains a unique 6-character alphanumeric Room Code (e.g., WAR-84K), an unguessable Shareable Invite URL (`app.domain.com/join/WAR-84K`), independent rule parameters, distinct grid states, segregated cron schedules, and isolated audit event logs.  
* **User-to-Room Relationship:** A single persistent user profile can participate across multiple active games simultaneously (e.g., a primary competitive match alongside a test match) via a centralized "My Active Games" Dashboard, guaranteeing zero cross-contamination of game state, push tokens, or notifications.

## **2.2 Low-Friction Authentication (Anti-Impersonation)**

* **Primary Auth (Recommended):** Discord OAuth and Google OAuth integration providing frictionless, single-click entry with zero passwords. Automatically imports user avatars, links external IDs to room seats, and establishes identity continuity for automated companion bot notifications.  
* **Fallback Auth (Guest / No-Account Mode):** Room Code combined with a 4-digit Secret PIN or cryptographically signed Magic Token. Users without an OAuth provider define a Display Name alongside a private PIN or claim a unique signed link. Device switches (e.g., moving from mobile to desktop prior to a scheduled tick) require PIN re-authentication to prevent URL sniffing and seat hijacking.

## **2.3 Invite Flow & Lobby Lifecycle**

* **LOBBY (Pre-Game / Invites Open):** The Host generates the room instance and distributes the access link. Players join, occupy an open seat, select a Display Name, choose a National Flag/Color profile, and toggle Ready status. The Host maintains moderation controls to kick unauthorized entries, lock entry slots, and reconfigure grid sizes or tick timers. The lobby automatically refuses new entrants once the capacity limit is reached.  
* **ACTIVE (In-Progress / Invites Locked):** Triggered when the Host selects "Start Game", executing procedural spawn placement and initiating the Action Point (AP) tick schedule. Mid-game entries are locked; subsequent visitors are prompted to re-authenticate an assigned seat or redirected to a restricted Public Spectator View displaying global coordinates without Fog-of-War stats.  
* **COMPLETED (Post-Game Archive):** Triggered immediately upon a single surviving victor or unanimous Mutual World Peace Draw. The game state executes a complete Fog-of-War Reveal, unlocking all hidden historical data—including non-lethal shot origins, secret AP transfers, range upgrades, and jury ballots—through an interactive visual timeline.

## **2.4 Session & WebSocket Security**

* **Connection Authentication:** Every active WebSocket handshake requires authentication through a cryptographically signed JWT or secure HTTP-only cookie referencing verified `user_id` and `room_id` pairs.  
* **Scoped Payloads:** The backend exclusively transmits segregated, player-specific payloads (`room:{id}:player:{userId}` for private attributes including HP, AP balance, and Range) and separated public payloads (`room:{id}:public` for positions and eliminations). Client inspection via browser developer tools exposes no hidden adversary data.

# **3\. Game Rules & Core Mechanics (Functional Requirements)**

## **3.1 Lobby & Match Configuration (Host Controls)**

* **Grid Dimensions:** Configurable N x N grid (Default: 15x15; Recommended for 10 players: 12x12 or 13x13, targeting 14 to 17 tiles per active player).  
* **Player Count:** Enforced bounds between 4 and 20 players per match.  
* **Spawn Logic:** Procedural coordinate generation enforcing a Chebyshev distance of at least 2, preventing players from spawning within each other's base 3x3 effective range.  
* **AP Tick Schedule:** Configurable Tick Intervals (12h, 17h, or 24h intervals; Default: 24h) tied to an explicit Tick Anchor Time localized to the host's timezone (Default: 22:00 / 10:00 PM).  
* **Range Upgrade Cap:** Upper bound on Range Radius expansions (Default: 2 upgrades, stepping radius from 1 to 2 to 3).  
* **Jury Award Timing:** Toggled between Immediate (granted instantly when an active candidate accumulates 3 valid votes) and Next Tick (processed synchronously with the daily AP distribution).

## **3.2 Player State & Starting Stats**

* **Identity:** Display Name, Custom Avatar / Flag selector.  
* **Status:** ALIVE or DEAD (Juror).  
* **Position:** (x, y) grid coordinates (Public).  
* **Health (HP):** Starts at 3 / Max 3 (Private).  
* **Action Points (AP):** Starts at 0 (Private, uncapped accumulation).  
* **Range Radius:** Starts at 1 (Private; calculated via Chebyshev distance `max(|x1 - x2|, |y1 - y2|) <= Range`, forming a 3x3 square perimeter).  
  \|---\|---\|---\|

## **3.3 Real-Time Actions**

Alliance operates without turns. Any living player holding sufficient AP may execute actions at any time. All actions resolve immediately on the authoritative backend server in strict chronological sequence (first-click resolution).

| Action | Cost | Validation Criteria | Resolution Effect |
| :---- | :---- | :---- | :---- |
| **Move** | 1 AP | Target tile (x', y') is orthogonally adjacent (\|x \- x'\| \+ \|y \- y'\| \= 1), within board boundaries, and currently unoccupied. | Updates player coordinates to (x', y') and immediately broadcasts position to all room subscribers. |
| **Attack** | 1 AP | Target player is ALIVE and located within the attacker's current Chebyshev range. | Decrements target HP by 1\. Emits private damage notice to target. Triggers Elimination routine if HP reaches 0\. |
| **Transfer AP** | 1 AP | Target player is ALIVE and located within sender's Chebyshev range (one-way visibility check). | Deducts 1 AP from sender, credits 1 AP to target. Emits private receipts to both involved actors. |
| **Upgrade Range** | 2 AP | Player's total upgrades used is strictly less than the configured Max Range Upgrades. | Increments Range Radius by \+1 (e.g., expanding area from 3x3 to 5x5). Update remains strictly private. |

## **3.4 Fog of War (Visibility Matrix)**

Information visibility is enforced at the backend serialization layer according to the access tier of the requesting client.

| Data Attribute | Self | Other Living Players | Dead Jurors |
| :---- | :---- | :---- | :---- |
| **Grid Coordinates (x, y)** | Yes | Yes | Yes |
| **Alive / Dead Status** | Yes | Yes | Yes |
| **Remaining Health (HP)** | Yes | No | No (Optional Spectator Toggle) |
| **Current AP Balance** | Yes | No | No |
| **Current Range Radius** | Yes | No | No |
| **Non-Lethal Attack Source** | N/A | No (Target receives hit notification only) | No |
| **Lethal Blow Source** | N/A | Yes (Broadcasted to global feed) | Yes |
| **AP Transfers** | Yes (Sender & Receiver only) | No | No |

## **3.5 Elimination & The Jury System**

* **Elimination Trigger:** When an active player's HP reaches 0, their state transitions to DEAD. The unit icon is replaced with a tombstone marker, all unspent AP in their reserve is destroyed, and an unmasking banner announces the elimination and killer's identity to the entire room.  
* **Jury Voting System:** Eliminated players join the Jury and receive access to the Ballot Interface. Each Juror casts 1 active vote for any surviving player and may modify their selection at any time prior to the lock window.  
* **Jury Payout Formula:** Surviving players receive bonus AP based on collective support:

\$\$\\text{Bonus AP} \= \\lfloor \\frac{\\text{Total Votes Received}}{3} \\rfloor\$\$

# **4\. User Interface & UX Requirements**

## **4.1 Core Screens**

* **Landing & Lobby Screen:** Clean dashboard for match generation, displaying 6-character room codes and shareable URLs. Provides input forms for display names and visual markers, accompanied by a host drawer to configure board scales, tick parameters, and spawn bounds.  
* **Main Game Board (Mobile-First Responsive Web App):** Central viewport rendering the spatial canvas with crisp player markers. Features a dynamic Range Overlay toggle (highlighting the user's active zone or previewing tiers 1, 2, and 3 around adversaries), a persistent HUD displaying personal HP, AP, Range level, and tick clocks, plus a context-sensitive Action Drawer for tile movement and target interaction.  
* **Public Activity Feed:** A chronological notification stream logging public incidents: game initiation, global AP distributions, confirmed eliminations, and validated Jury allocations.  
* **Jury Ballot Modal:** Restricted modal for DEAD participants listing eligible survivors, active aggregate tallies (dependent on match visibility toggles), and single-tap vote assignment buttons.

## **4.2 Critical UX Details for Real-Time Tension**

* **Atomic Server Time Sync:** Client interfaces run a continuous synchronization cycle against backend time to prevent local hardware clock drift from disrupting precise last-second action execution.  
* **Confirmation Safeguards vs. Speed:** A settings toggle between "Safe Mode" (modal prompts on AP spend) and "Fast-Fire Mode" (zero confirmation dialogues), allowing rapid multi-AP salvos directly preceding tick cutoffs.  
* **Push & Webhook Integrations:** Support for outbound Discord Webhooks to dispatch event alerts (such as daily AP drops and player deaths) into dedicated external community channels.

# **5\. Technical Architecture & Edge Cases**

## **5.1 Recommended Tech Stack**

* **Frontend:** React / Next.js or Vue paired with Tailwind CSS, configured with responsive touch targets (minimum 44x44px) optimized for mobile browser play.  
* **Backend & Realtime Sync:** Node.js (Express or Fastify) driving Socket.io connections (or managed real-time databases) to maintain sub-100ms state synchronization across clients.  
* **Database Layer:** PostgreSQL or SQLite utilizing strict row-level isolation and transactional write locks to guarantee atomic operation handling.

## **5.2 Concurrency & Edge-Case Handling**

* **Simultaneous Lethal Exchanges:** If two actions targeting elimination resolve within millisecond windows, the initial atomic database transaction processes the kill, sets the victim status to DEAD, and aborts the second action while returning unspent AP to the second actor.  
* **Target Evacuation Mid-Action:** Range bounds are re-verified inside the execution transaction. If a target steps out of Chebyshev bounds prior to an attack resolution, the action is rejected and the client receives an error toast notification.  
* **Cron Distribution Precision:** Background workers (BullMQ or node-cron) run against absolute UTC timestamps to guarantee that global daily AP drop cycles execute on the exact second configured.

# **6\. Development Milestones (MVP Roadmap)**

* **Phase 1 (Auth, Rooms & Core Engine):** Establish multi-room routing, implement OAuth/PIN authentication, construct database schemas, create atomic action transactions, and write server-side Fog-of-War data serializers.  
* **Phase 2 (Real-Time Client):** Deliver the responsive canvas grid, integrate custom unit overlays, establish server clock synchronization, and wire bi-directional WebSocket state updates.  
* **Phase 3 (Endgame & Social Features):** Implement the post-elimination Jury interface, configure UTC cron schedules for AP drops, add Fast-Fire action controls, set up Discord webhooks, and build the post-game historical replay system.

