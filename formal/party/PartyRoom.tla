---------------------------- MODULE PartyRoom ----------------------------
(***************************************************************************)
(* `Fixed` names the fixes this model checks. Taking one out of it is     *)
(* how the code looked before that commit; TLC must then find the bug.    *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS People,   \* permanent profiles
          Guests,   \* temporary profiles from a one-use link
          Rooms, Titles,
          MaxInvites, MaxJobs, MaxNet,
          Fixed,    \* subset of {"4b33638", "8939ce9", "6f0a143", "c77f870", "d55f1fd"}
          Concern   \* "playback", "presence" or "invites": which mutations run in this check

Everyone == People \cup Guests
Has(fix) == fix \in Fixed

VARIABLES
  row,        \* row[r][p]: "none" | "in" | "left" (roomMembers.left) ...
  swept,      \* swept[r][p]: roomMembers.swept
  joinedAt,   \* joinedAt[r][p]: order of first join in r (roomMembers.joinedAt, only its order matters), 0 = never
  host,       \* rooms.hostId
  open,       \* not rooms.closedAt
  media,      \* rooms.media.videoId
  status,     \* rooms.status: "preparing" | "ready"
  job,        \* rooms.jobId
  pbFrom,     \* who wrote rooms.playback last: "server", or the press [title, ready] that did
  shown,
  asleep,
  invites,
  settledInviteReanswered,
  switchReq,
  switchMisused,
  leftOnPurpose,
  inFlight

vars == <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, asleep,
          invites, settledInviteReanswered, switchReq, switchMisused, leftOnPurpose, inFlight>>

None == "none"
NoShow == [t |-> None, rdy |-> FALSE]
Server == [t |-> "server", rdy |-> TRUE]
NoSwitch == [by |-> None, title |-> None, declined |-> FALSE]
In(r, p) == row[r][p] = "in"
Here(r) == {p \in Everyone : In(r, p)}

(* rooms.ts create and createParty *)
Init ==
  /\ host \in {h \in [Rooms -> People] : \A r, q \in Rooms : r # q => h[r] # h[q]}
  /\ row = [r \in Rooms |-> [p \in Everyone |-> IF p = host[r] THEN "in" ELSE None]]
  /\ swept = [r \in Rooms |-> [p \in Everyone |-> FALSE]]
  /\ joinedAt = [r \in Rooms |-> [p \in Everyone |-> IF p = host[r] THEN 1 ELSE 0]]
  /\ open = [r \in Rooms |-> TRUE]
  /\ media \in [Rooms -> Titles]
  /\ status = [r \in Rooms |-> "ready"]
  /\ job = [r \in Rooms |-> 0]
  /\ pbFrom = [r \in Rooms |-> Server]
  /\ shown = [p \in Everyone |-> [r \in Rooms |-> IF p = host[r] THEN [t |-> media[r], rdy |-> TRUE] ELSE NoShow]]
  /\ asleep = [p \in Everyone |-> FALSE]
  /\ invites = <<>>
  /\ settledInviteReanswered = FALSE
  /\ switchReq = [r \in Rooms |-> NoSwitch]
  /\ switchMisused = FALSE
  /\ leftOnPurpose = [r \in Rooms |-> [p \in Everyone |-> FALSE]]
  /\ inFlight = {}

Send(m) == /\ Cardinality(inFlight) < MaxNet
           /\ inFlight' = inFlight \cup {m}

(* lib/rooms.ts passHost *)
PassHost(r, remaining) ==
  LET perm == {p \in remaining \cap People : joinedAt[r][p] > 0}
  IN IF perm = {} THEN host' = host
     ELSE host' = [host EXCEPT ![r] = CHOOSE p \in perm : \A q \in perm : joinedAt[r][p] <= joinedAt[r][q]]

(* lib/rooms.ts leaveOtherParties *)
Skipped(r, p, keep) == r = keep \/ row[r][p] = None \/ (row[r][p] = "left" /\ (~swept[r][p] \/ ~Has("d55f1fd")))
LeaveOthers(p, keep) == [r \in Rooms |-> [row[r] EXCEPT ![p] = IF Skipped(r, p, keep) THEN @ ELSE "left"]]

(* rooms.ts join *)
Join(r, p) ==
  /\ ~In(r, p)
  /\ p \in Guests => \A q \in Rooms : row[q][p] # None => q = r   \* requireGuestRoom
  /\ row' = [LeaveOthers(p, r) EXCEPT ![r][p] = "in"]
  /\ swept' = [q \in Rooms |-> [swept[q] EXCEPT ![p] = IF q = r \/ (~Skipped(q, p, r) /\ Has("d55f1fd")) THEN FALSE ELSE @]]
  /\ joinedAt' = IF joinedAt[r][p] = 0
                 THEN [joinedAt EXCEPT ![r][p] = 1 + Cardinality({q \in Everyone : joinedAt[r][q] > 0})]
                 ELSE joinedAt
  /\ open' = [open EXCEPT ![r] = TRUE]
  /\ leftOnPurpose' = [q \in Rooms |-> [leftOnPurpose[q] EXCEPT ![p] = IF q = r THEN FALSE ELSE @]]
  /\ invites' = [i \in DOMAIN invites |-> IF invites[i].room = r /\ invites[i].to = p /\ invites[i].status = "pending"
                                         THEN [invites[i] EXCEPT !.status = "accepted"] ELSE invites[i]]
  /\ shown' = IF Concern = "playback" THEN [shown EXCEPT ![p][r] = [t |-> media[r], rdy |-> status[r] = "ready"]] ELSE shown
  /\ UNCHANGED <<host, media, status, job, pbFrom, asleep, settledInviteReanswered, switchReq, switchMisused, inFlight>>

(* rooms.ts leave *)
Leave(r, p) ==
  /\ open[r] /\ row[r][p] # None
  /\ row' = [row EXCEPT ![r][p] = "left"]
  /\ swept' = IF Has("d55f1fd") THEN [swept EXCEPT ![r][p] = FALSE] ELSE swept
  /\ leftOnPurpose' = [leftOnPurpose EXCEPT ![r][p] = TRUE]
  /\ LET stillHere == Here(r) \ {p}
     IN IF host[r] = p /\ Has("8939ce9") THEN PassHost(r, stillHere) ELSE host' = host
  /\ UNCHANGED <<joinedAt, open, media, status, job, pbFrom, shown, asleep, invites, settledInviteReanswered,
                 switchReq, switchMisused, inFlight>>

(* rooms.ts closeIfEmpty; lib/rooms.ts closeRoom *)
Close(r) ==
  /\ open[r] /\ Here(r) = {}
  /\ open' = [open EXCEPT ![r] = FALSE]
  /\ swept' = IF Has("d55f1fd") THEN [swept EXCEPT ![r] = [p \in Everyone |-> FALSE]] ELSE swept
  /\ UNCHANGED <<row, joinedAt, host, media, status, job, pbFrom, shown, asleep, invites,
                 settledInviteReanswered, switchReq, switchMisused, leftOnPurpose, inFlight>>

(* rooms.ts sweep *)
Sweep(r) ==
  /\ open[r]
  /\ LET gone == {p \in Here(r) : asleep[p]}
         stillHere == Here(r) \ gone
     IN /\ row' = [row EXCEPT ![r] = [p \in Everyone |-> IF p \in gone THEN "left" ELSE row[r][p]]]
        /\ swept' = [swept EXCEPT ![r] = [p \in Everyone |-> IF p \in gone THEN TRUE ELSE swept[r][p]]]
        /\ IF host[r] \notin stillHere /\ Has("8939ce9") THEN PassHost(r, stillHere) ELSE host' = host
  /\ \E expire \in SUBSET {i \in DOMAIN invites : invites[i].room = r /\ invites[i].status = "pending"} :
       invites' = [i \in DOMAIN invites |-> IF i \in expire THEN [invites[i] EXCEPT !.status = "expired"] ELSE invites[i]]
  /\ UNCHANGED <<joinedAt, open, media, status, job, pbFrom, shown, asleep, settledInviteReanswered, switchReq,
                 switchMisused, leftOnPurpose, inFlight>>

Sleep(p) == /\ ~asleep[p]
            /\ asleep' = [asleep EXCEPT ![p] = TRUE]
            /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, invites,
                           settledInviteReanswered, switchReq, switchMisused, leftOnPurpose, inFlight>>

Wake(p) == /\ asleep[p]
           /\ asleep' = [asleep EXCEPT ![p] = FALSE]
           /\ LET beats == {[kind |-> "beat", room |-> r, who |-> p] : r \in {q \in Rooms : row[q][p] # None}}
              IN /\ Cardinality(inFlight \cup beats) <= MaxNet
                 /\ inFlight' = inFlight \cup beats
           /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, invites,
                          settledInviteReanswered, switchReq, switchMisused, leftOnPurpose>>

(* rooms.ts heartbeat *)
Heartbeat(m) ==
  /\ m.kind = "beat"
  /\ inFlight' = inFlight \ {m}
  /\ LET r == m.room  p == m.who
     IN IF row[r][p] = "left" /\ (~swept[r][p] \/ ~open[r])
        THEN UNCHANGED <<row, swept>>
        ELSE /\ row' = [row EXCEPT ![r][p] = "in"]
             /\ swept' = [swept EXCEPT ![r][p] = FALSE]
  /\ UNCHANGED <<joinedAt, host, open, media, status, job, pbFrom, shown, asleep, invites, settledInviteReanswered,
                 switchReq, switchMisused, leftOnPurpose>>

See(p, r) ==
  /\ In(r, p)
  /\ shown[p][r] # [t |-> media[r], rdy |-> status[r] = "ready"]
  /\ shown' = [shown EXCEPT ![p][r] = [t |-> media[r], rdy |-> status[r] = "ready"]]
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, asleep, invites,
                 settledInviteReanswered, switchReq, switchMisused, leftOnPurpose, inFlight>>

(* playbackSync.ts send *)
Press(p, r) ==
  /\ In(r, p) /\ shown[p][r] # NoShow
  /\ Send([kind |-> "press", room |-> r, who |-> p, title |-> shown[p][r].t, rdy |-> shown[p][r].rdy])
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, asleep, invites,
                 settledInviteReanswered, switchReq, switchMisused, leftOnPurpose>>

(* rooms.ts control *)
Control(m) ==
  /\ m.kind = "press"
  /\ inFlight' = inFlight \ {m}
  /\ LET r == m.room
         stale == m.title # media[r] \/ status[r] # "ready"
     IN IF row[m.room][m.who] = None \/ (stale /\ Has("4b33638"))
        THEN pbFrom' = pbFrom
        ELSE pbFrom' = [pbFrom EXCEPT ![r] = [t |-> m.title, rdy |-> status[r] = "ready"]]
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, shown, asleep, invites, settledInviteReanswered,
                 switchReq, switchMisused, leftOnPurpose>>

(* lib/rooms.ts startJob, from changeMedia, advance, playNow, an accepted switch... *)
StartJob(r, t) ==
  /\ job' = [job EXCEPT ![r] = @ + 1]
  /\ media' = [media EXCEPT ![r] = t]
  /\ status' = [status EXCEPT ![r] = "preparing"]
  /\ pbFrom' = [pbFrom EXCEPT ![r] = Server]
  /\ switchReq' = [switchReq EXCEPT ![r] = NoSwitch]

ChangeMedia(p, r, t) ==
  /\ In(r, p) /\ job[r] < MaxJobs
  /\ StartJob(r, t)
  /\ UNCHANGED <<row, swept, joinedAt, host, open, shown, asleep, invites, settledInviteReanswered, switchMisused,
                 leftOnPurpose, inFlight>>

(* engine.prepare: rooms.ts setReady *)
SetReady(r) ==
  /\ status[r] = "preparing"
  /\ status' = [status EXCEPT ![r] = "ready"]
  /\ pbFrom' = [pbFrom EXCEPT ![r] = Server]
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, job, shown, asleep, invites, settledInviteReanswered,
                 switchReq, switchMisused, leftOnPurpose, inFlight>>

(* invites.ts send *)
Invite(from, r, to) ==
  /\ from # to /\ open[r] /\ row[r][from] # None /\ to \in People
  /\ Len(invites) < MaxInvites
  /\ LET cancel(i) == invites[i].to = to /\ invites[i].status = "pending" /\ ((invites[i].room = r /\ Has("6f0a143")) \/ invites[i].from = from)
     IN invites' = Append([i \in DOMAIN invites |-> IF cancel(i) THEN [invites[i] EXCEPT !.status = "cancelled"] ELSE invites[i]],
                          [room |-> r, to |-> to, from |-> from, status |-> "pending"])
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, asleep, settledInviteReanswered,
                 switchReq, switchMisused, leftOnPurpose, inFlight>>

(* invites.ts respond *)
Respond(i, accept) ==
  /\ i \in DOMAIN invites
  /\ IF invites[i].status # "pending" /\ Has("6f0a143")
     THEN UNCHANGED <<invites, settledInviteReanswered>>
     ELSE /\ settledInviteReanswered' = (settledInviteReanswered \/ invites[i].status # "pending")
          /\ invites' = [invites EXCEPT ![i].status = IF accept THEN "accepted" ELSE "declined"]
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, asleep, switchReq,
                 switchMisused, leftOnPurpose, inFlight>>

(* rooms.ts requestSwitch *)
RequestSwitch(p, r, t) ==
  /\ In(r, p) /\ Here(r) \ {p} # {} /\ switchReq[r] = NoSwitch /\ t # media[r]
  /\ switchReq' = [switchReq EXCEPT ![r] = [by |-> p, title |-> t, declined |-> FALSE]]
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, asleep, invites,
                 settledInviteReanswered, switchMisused, leftOnPurpose, inFlight>>

(* rooms.ts answerSwitch *)
AnswerSwitch(p, r, accept) ==
  /\ row[r][p] # None /\ switchReq[r] # NoSwitch /\ ~switchReq[r].declined
  /\ ~(Has("c77f870") /\ switchReq[r].by = p)
  /\ switchMisused' = (switchMisused \/ switchReq[r].by = p)
  /\ IF accept
     THEN /\ job[r] < MaxJobs
          /\ StartJob(r, switchReq[r].title)
     ELSE /\ switchReq' = [switchReq EXCEPT ![r].declined = TRUE]
          /\ UNCHANGED <<job, media, status, pbFrom>>
  /\ UNCHANGED <<row, swept, joinedAt, host, open, shown, asleep, invites, settledInviteReanswered, leftOnPurpose, inFlight>>

(* rooms.ts cancelSwitch *)
CancelSwitch(p, r) ==
  /\ row[r][p] # None /\ switchReq[r] # NoSwitch
  /\ ~(Has("c77f870") /\ switchReq[r].by # p)
  /\ switchMisused' = (switchMisused \/ switchReq[r].by # p)
  /\ switchReq' = [switchReq EXCEPT ![r] = NoSwitch]
  /\ UNCHANGED <<row, swept, joinedAt, host, open, media, status, job, pbFrom, shown, asleep, invites,
                 settledInviteReanswered, leftOnPurpose, inFlight>>

PlaybackNext ==
  \/ \E r \in Rooms, p \in Everyone :
       \/ Join(r, p) \/ Leave(r, p) \/ See(p, r) \/ Press(p, r) \/ CancelSwitch(p, r)
       \/ \E t \in Titles : ChangeMedia(p, r, t) \/ RequestSwitch(p, r, t)
       \/ \E a \in BOOLEAN : AnswerSwitch(p, r, a)
  \/ \E r \in Rooms : SetReady(r)
  \/ \E m \in inFlight : Control(m)

PresenceNext ==
  \/ \E r \in Rooms, p \in Everyone : Join(r, p) \/ Leave(r, p)
  \/ \E r \in Rooms : Close(r) \/ Sweep(r)
  \/ \E p \in Everyone : Sleep(p) \/ Wake(p)
  \/ \E m \in inFlight : Heartbeat(m)

InvitesNext ==
  \/ \E r \in Rooms, p \in Everyone : Join(r, p) \/ Leave(r, p) \/ \E to \in People : Invite(p, r, to)
  \/ \E r \in Rooms : Sweep(r)
  \/ \E i \in DOMAIN invites, a \in BOOLEAN : Respond(i, a)

PlaybackSpec == Init /\ [][PlaybackNext]_vars
PresenceSpec == Init /\ [][PresenceNext]_vars
InvitesSpec == Init /\ [][InvitesNext]_vars

-----------------------------------------------------------------------------
(* 4b33638 *)
LatePressesNeverMove == \A r \in Rooms : pbFrom[r] = Server \/ (pbFrom[r].t = media[r] /\ pbFrom[r].rdy)

(* 8939ce9 *)
HostIsHere(r) == open[r] /\ Here(r) \cap People # {} => host[r] \in Here(r)
HostPassesOnLeave == [][\A r \in Rooms : (Leave(r, host[r]) \/ Sweep(r)) => HostIsHere(r)']_vars
GuestsNeverHost == \A r \in Rooms : host[r] \in People

(* 6f0a143 *)
OneInvitePerPerson == \A r \in Rooms, p \in People :
  Cardinality({i \in DOMAIN invites : invites[i].room = r /\ invites[i].to = p /\ invites[i].status = "pending"}) <= 1
SettledInvitesStay == ~settledInviteReanswered

(* c77f870 *)
SwitchAnsweredByOthers == ~switchMisused

(* d55f1fd *)
LeaveSticks == \A r \in Rooms, p \in Everyone : leftOnPurpose[r][p] => ~In(r, p)
OnePartyAtATime == \A p \in Everyone : Cardinality({r \in Rooms : In(r, p)}) <= 1

Symmetric == Permutations(People) \cup Permutations(Rooms)

PresenceView == <<row, swept, joinedAt, host, open, asleep, leftOnPurpose, inFlight>>
InvitesView == <<row, open, invites, settledInviteReanswered>>

TypeOK == /\ \A r \in Rooms : status[r] \in {"preparing", "ready"} /\ media[r] \in Titles
          /\ inFlight \subseteq [kind : {"press"}, room : Rooms, who : Everyone, title : Titles, rdy : BOOLEAN]
                          \cup [kind : {"beat"}, room : Rooms, who : Everyone]
=============================================================================
