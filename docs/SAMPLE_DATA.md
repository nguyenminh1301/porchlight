# Porchlight: Sample Data

Status: draft. Everything here is fictional. No real person, phone number or address is used. The seed loader reads this spec (as `seed/sample.json`) on first start and on "Reset demo data".

## 1. Rules

- **Day 0** is the demo day, always a Thursday evening (the designs show Thursday, Dec 17). The loader stores every date as an offset from Day 0 and shifts it to the current week, so the data looks fresh whenever it is recorded or judged. Dates below show the Dec 17 example in brackets.
- **Clock**: the demo story is frozen at 7:14 PM on Day 0 (Maggie's call in progress). A `DEMO_CLOCK` setting can pin this time for recording; otherwise the real clock is used.
- **Phones**: every number uses the 555-01XX block, which is reserved for fiction in North America. Area code 613 matches the weather location below. None of these numbers can be dialled. In the showcase, a `DEMO_DIAL_TO` setting sends every outbound resident call to the owner's own phone and a `DEMO_SMS_TO` setting sends volunteer texts to a second phone the owner controls.
- **Location**: a fictional neighborhood. Weather comes from Open-Meteo for a real point (Kingston, Ontario: lat 44.2312, lng -76.4860) because the forecast needs coordinates; street names and house numbers are invented. A `WEATHER_OVERRIDE` fixture (section 9) makes the cold snap repeatable for the video.
- **Photos**: the 7 photo keys already used in the designs (`maggie`, `walt`, `lan`, `raj`, `asha`, `theo`, `ama`, `wren`) map to the licensed portraits chosen during design. Everyone else shows initials, as on the designs.

## 2. Schema additions this data needs

DESIGN.md section 14 does not yet hold these. Each is small and shown on an approved screen.

| Table | Add | Why |
|---|---|---|
| `clubs` | `coordinator_name`, `weather_lat`, `weather_lng` | "Jordan Lee" in the sidebar; weather point |
| `residents` | `age`, `address` (full, private), `lives_alone`, `photo_key`, `emergency_contact_name`, `emergency_contact_phone`, `consent_recorded_by` | Resident detail header and "Contacts and consent" card; cold-snap rule |
| `residents` | `notes` becomes `coordinator_facts` (JSON list of `{text, added_by}`) | "Uses a cane outdoors. Added by Jordan" in "What Porchlight remembers" |
| `volunteers` | `year_label`, `study_label`, `photo_key` | "3rd year · Nursing" on Volunteers |
| `calls` | `duration_s`, `scheduled_for` | "11 min", "Up next" |

## 3. Club

| Field | Value |
|---|---|
| name | Elm Street Student Club |
| coordinator_name | Jordan Lee |
| coordinator_phone | (613) 555-0190 |
| weather point | 44.2312, -76.4860 |

## 4. Residents (24)

Counts the designs need: 24 on the call list; 1 Needs attention (red), 2 Check in soon (yellow), 21 Doing well (green). 19 live alone.

### Call plans

All calls fall between 6:00 and 8:30 PM. Thursday is the club's main call night, so all 24 residents get a Thursday call. Twenty also get a second weekly call on another day; four are weekly only.

| Second call day | Residents | Count |
|---|---|---|
| Tuesday | Maggie, Lan, Henry, Bernard, Ruth | 5 |
| Monday | Raj, Asha, Oleg, Joan, Clarence | 5 |
| Wednesday | Irene, Harold, Mae | 3 |
| Friday | Rosa, Dorothy, Frank | 3 |
| Saturday | Vera, George | 2 |
| Sunday | Agnes, Tomas | 2 |
| Thursday only (weekly) | Walt, Gloria, Ed, Nell | 4 |

Resulting week strip on Schedule: Mon 5, Tue 5, Wed 3, Thu 24, Fri 3 calls and 3 needs, Sat 2 + 4 cold-snap calls = 6, Sun 2. The Schedule design shows "Tue 22 calls"; the built screen computes counts from data, so it will read 5. Every other count matches.

### Main demo residents

| id | Name (preferred) | Age | Address (private) / area | Lives alone | Phone | Plan | Care |
|---|---|---|---|---|---|---|---|
| maggie | Margaret Ellison (Maggie) | 81 | 14 Alder Lane / Alder Lane | yes | (613) 555-0142 | Tue + Thu, 7:00 PM | red |
| lan | Lan Tran | 77 | 3 Cedar Row / Cedar Row | yes | (613) 555-0143 | Tue + Thu, 6:00 PM | yellow |
| raj | Raj Mehta | 84 | 9 Birch Court / Birch Court | yes | (613) 555-0144 | Mon + Thu, 6:30 PM | yellow |
| walt | Walter Brennan (Walt) | 79 | 52 Maple Street / Maple Street | yes | (613) 555-0145 | Thu weekly, 7:30 PM | green |
| asha | Asha Pillai | 76 | 27 Elm Street / Elm Street | yes | (613) 555-0146 | Mon + Thu, 6:45 PM | green |

Coordinator facts and contacts:

- **Maggie**: uses a cane outdoors (added by Jordan). Emergency contact Daniel Ellison, son, (613) 555-0187. Consent recorded on Day -19 [Nov 28] by Jordan Lee.
- **Lan**: prefers slower speech and short questions (added by Jordan). Emergency contact Minh Tran, daughter, (613) 555-0188. Consent Day -17.
- **Raj**: walks with a frame indoors; does not drive (added by Jordan). Emergency contact Priti Mehta, niece, (613) 555-0189. Consent Day -16.
- **Walt**: hard of hearing, speak clearly (added by Jordan). Emergency contact Karen Brennan, daughter, (613) 555-0186. Consent Day -25.
- **Asha**: none. Emergency contact Vikram Pillai, son, (613) 555-0185. Consent Day -14.

### Other residents (green, no open needs)

| id | Name | Age | Area | Lives alone | Phone | Plan, time | Notes for the agent |
|---|---|---|---|---|---|---|---|
| gloria | Gloria Fenn | 88 | Willow Way | no (lives with sister) | (613) 555-0147 | Thu weekly, 7:45 PM | Knits hats for the church sale |
| ed | Ed Marsh | 82 | Spruce Avenue | no (lives with wife) | (613) 555-0148 | Thu weekly, 8:15 PM | Retired bus driver |
| nell | Nell Abbott | 86 | Orchard Court | yes | (613) 555-0149 | Thu weekly, 8:30 PM | Has a cat called Biscuit |
| rosa | Rosa Delgado | 74 | Orchard Court | yes | (613) 555-0150 | Thu + Fri, 6:00 PM | Sings in a choir |
| dorothy | Dorothy Kaplan | 80 | Pine Street | yes | (613) 555-0151 | Thu + Fri, 7:00 PM | New furnace fitted this week |
| frank | Frank Novak | 83 | Maple Street | yes | (613) 555-0152 | Thu + Fri, 7:15 PM | Builds model trains |
| henry | Henry Osei | 78 | Alder Lane | yes | (613) 555-0153 | Tue + Thu, 6:15 PM | Former math teacher |
| bernard | Bernard Kowalski | 85 | Pine Street | no (lives with son) | (613) 555-0154 | Tue + Thu, 6:20 PM | Does crosswords |
| ruth | Ruth Nakamura | 79 | Cedar Row | yes | (613) 555-0155 | Tue + Thu, 6:40 PM | Volunteers at the library |
| oleg | Oleg Petrov | 81 | Spruce Avenue | yes | (613) 555-0156 | Mon + Thu, 6:10 PM | Plays chess online |
| joan | Joan Whitaker | 86 | Willow Way | yes | (613) 555-0157 | Mon + Thu, 6:25 PM | Grandson visits monthly |
| clarence | Clarence Boyd | 76 | Elm Street | no (lives with wife) | (613) 555-0158 | Mon + Thu, 6:35 PM | Fixes old radios |
| irene | Irene Castillo | 82 | Birch Court | yes | (613) 555-0159 | Wed + Thu, 6:05 PM | Learning video calls on a tablet |
| harold | Harold Lindqvist | 87 | Maple Street | no (lives with wife) | (613) 555-0160 | Wed + Thu, 6:45 PM | Watches birds at the feeder |
| mae | Mae Robinson | 84 | Pine Street | yes | (613) 555-0161 | Wed + Thu, 6:55 PM | Shares photos with family by phone |
| vera | Vera Hoffman | 80 | Alder Lane | yes | (613) 555-0162 | Sat + Thu, 6:15 PM | Bakes on Sundays |
| george | George Pappas | 78 | Cedar Row | yes | (613) 555-0163 | Sat + Thu, 6:50 PM | Follows soccer |
| agnes | Agnes Murphy | 91 | Willow Way | yes | (613) 555-0164 | Sun + Thu, 6:30 PM | Oldest on the list; loves radio plays |
| tomas | Tomas Silva | 75 | Spruce Avenue | yes | (613) 555-0165 | Sun + Thu, 7:05 PM | Walks a small dog |

Lives alone: Maggie, Lan, Raj, Walt, Asha, Nell, Rosa, Dorothy, Frank, Henry, Ruth, Oleg, Joan, Irene, Mae, Vera, George, Agnes, Tomas = 19.

## 5. Care levels

Settings defaults (from the Settings design): missed calls in a row 3 each; need still open after its date 2 each; more than 14 days without a student visit 1; low mood on 2 calls in a row 2; overnight low below the cold limit 2; emergency alert not yet seen 4 each. Bands: green 0 to 3, yellow from 4, red from 8.

**Risk heard on the call = 6 points (approved).** Maggie's red level comes from a risk heard on the call (icy steps, uses a cane, lives alone), so this factor is part of the defaults. The Settings design needs one more row for it.

The cold factor uses the lowest overnight forecast in the next 48 hours. With the override in section 9 (−11 °C Friday night), every resident has its 2 points tonight.

| Resident | Points | Total | Level | Reasons shown |
|---|---|---|---|---|
| Maggie | cold 2 + risk heard on the call 6 | 8 | red | Icy porch steps, uses a cane, lives alone |
| Lan | cold 2 + 1 missed call 3 | 5 | yellow | No answer at 6:05 PM; cold snap |
| Raj | cold 2 + low mood on 2 calls 2 | 4 | yellow | Low on groceries; quieter on the last two calls |
| Everyone else | cold 2, plus 1 if no student visit in 14 days | 2 or 3 | green | — |

Cold-snap extra call rule (DESIGN section 12): residents who live alone **and** are yellow or red, or are 88 or older (both settings). Tonight that selects exactly the designs' "4 neighbors": Maggie, Lan, Raj and Agnes (91). The Settings design says "Next day, for neighbors who live alone"; its help text should become "Next day, for neighbors who live alone and need closer contact".

Saturday extra calls: Maggie 7:00 PM, Raj 6:30 PM, Lan 6:00 PM, Agnes 6:30 PM (Agnes also has her Sunday call).

## 6. Volunteers (14)

Counts the designs need: 14 in the club, 6 on shift tonight, 4 with a car, 8 off tonight; 48.5 service hours and 24 needs done in December.

| id | Name | Year · study | Phone | Skills | Tonight | Has car | Dec needs | Dec hours |
|---|---|---|---|---|---|---|---|---|
| wren | Wren Callahan | 3rd year · Nursing | (613) 555-0170 | Meals, Visits, Errands | On shift, busy: bringing soup to Asha | no | 5 | 9.5 |
| theo | Theo Mensah | 2nd year · Engineering | (613) 555-0171 | Snow, Repairs, Errands | On shift, free until 10 PM | no | 4 | 8 |
| ama | Ama Owusu | 4th year · Social work | (613) 555-0172 | Has a car, Groceries, Visits | On shift, free until 9 PM | yes | 4 | 7.5 |
| diego | Diego Ruiz | 2nd year · Business | (613) 555-0173 | Has a car, Snow | On shift, free until 9:30 PM | yes | 2 | 5 |
| priya | Priya Nair | 1st year · Biology | (613) 555-0174 | Tech help, Visits | On shift, free until 8:30 PM | no | 2 | 4.5 |
| sam | Sam Okafor | 3rd year · History | (613) 555-0175 | Groceries, Errands | On shift, free until 10 PM | no | 1 | 3 |
| hana | Hana Kim | 2nd year · Education | (613) 555-0176 | Tech help, Visits | Off, back Mon | no | 1 | 3.5 |
| ivy | Ivy Chen | 1st year · Nutrition | (613) 555-0177 | Groceries, Meals | Off, back Sat | no | 0 | 0 |
| marcus | Marcus Bell | 3rd year · Kinesiology | (613) 555-0178 | Has a car, Snow, Repairs | Off, back Sat | yes | 2 | 2 |
| lucia | Lucia Romano | 2nd year · Music | (613) 555-0179 | Has a car, Visits | Off, back Sat | yes | 2 | 2 |
| noah | Noah Fischer | 1st year · Computing | (613) 555-0180 | Tech help, Errands | Off, back Fri | no | 1 | 1 |
| zara | Zara Ahmed | 2nd year · Psychology | (613) 555-0181 | Meals, Visits | Off, back Mon | no | 1 | 1 |
| elliot | Elliot Park | 4th year · Architecture | (613) 555-0182 | Repairs, Snow | Off, back Sun | no | 1 | 1 |
| femi | Femi Adebayo | 1st year · English | (613) 555-0183 | Errands, Visits | Off, back Fri | no | 1 | 0.5 |

Totals: hours 48.5; per-volunteer done counts 27, which is 24 needs because 3 were paired home visits. Locations: each volunteer gets a point within 1.5 km of the club; Theo is 0.3 mi from Maggie, Ama 0.6 mi from Raj, Sam 0.4 mi from Walt, as the designs say.

Friday availability that matters: Ama free from 3:00 PM (so "free Friday afternoon" fits Raj's groceries by 6 PM, but not Lan's 2:00 PM ride); Diego in class 1:00 to 4:00 PM; Marcus and Lucia away until Saturday. That is why Lan's ride shows "No student with a car free yet".

## 7. Needs

### Open and in progress on Day 0

| Need | Resident | Type | Urgency | From call | Window | Status | Matching shown |
|---|---|---|---|---|---|---|---|
| Salt and shovel the porch steps | Maggie | snow | high | Day 0, 7:15 PM | by Fri 10 AM | offered to Theo, waiting for YES | Theo, 0.3 mi, free until 10 PM, has done 2 snow jobs |
| Pick up groceries before Saturday | Raj | groceries | normal | Day 0, 6:31 PM | by Fri 6 PM | offered to Ama, waiting for YES | Ama, 0.6 mi, free Friday afternoon, has a car |
| Ride to the pharmacy on Friday | Lan | ride | normal | Day -2 [Tue Dec 15] | Fri 2 PM | open, no match | No student with a car free at 2 PM |
| Bring soup for supper | Asha | meal | normal | Day 0, 6:50 PM | tonight by 8 PM | accepted by Wren, YES at 6:58 PM, on the way | — |

Needs queue badge: 3 waiting for a student (the first three).

SMS offer seeded for Theo (from the Needs queue design): "Porchlight: Can you salt and shovel Maggie's porch steps on Alder Lane by Fri 10 AM? Reply YES to take it."

### Done in December (24)

| Day | Need | Resident | Type | Students (hours) |
|---|---|---|---|---|
| -16 | Company visit, tea and cards | Gloria | visit (pair) | Wren (2.5), Priya (2.5) |
| -15 | Shovel and salt the front path | Bernard | snow | Theo (1.5) |
| -15 | Post a parcel | Clarence | errand | Noah (1) |
| -14 | Weekly groceries | Lan | groceries | Ama (1.5) |
| -13 | Drop off a cooked meal | Raj | meal | Wren (1.5) |
| -12 | Clear the driveway after snowfall | Oleg | snow | Diego (2) |
| -11 | Set up large text and photo sharing on a phone | Mae | tech | Hana (3.5) |
| -11 | Company visit | Agnes | visit (pair) | Marcus (1), Lucia (1) |
| -10 | Ride to a clinic appointment | Rosa | ride | Ama (2.5) |
| -10 | Drop off a cooked meal | Joan | meal | Zara (1) |
| -9 | Milk and bread after the storm | Maggie | groceries | Wren (1.5) |
| -8 | Fix a loose stair railing | Frank | repair | Theo (2.5) |
| -8 | Set up video calls on a tablet | Irene | tech | Priya (2) |
| -8 | Weekly groceries | Vera | groceries | Lucia (1) |
| -7 | Ride to the bank and grocery store | Ruth | ride | Ama (3) |
| -7 | Replace the smoke alarm battery | George | repair | Elliot (1) |
| -6 | Groceries and a pharmacy pickup | Nell | groceries | Wren (2.5) |
| -5 | Company visit, cards and the hockey highlights | Walt | visit (pair) | Theo (3), Sam (3) |
| -4 | Ride to the library | Agnes | ride | Diego (3) |
| -4 | Shovel the front walk | Tomas | snow | Marcus (1) |
| -3 | Help book a furnace repair | Dorothy | phone | Wren (1.5) |
| -2 | Shovel the front walk | Henry | snow | Theo (1) |
| -1 | Replace the porch light bulb | Maggie | repair | Ama (0.5) |
| -1 | Return library books | Ruth | errand | Femi (0.5) |

The last three match the "Recently done" list and the "Reported hours" list on the designs. Theo's two snow jobs, Sam's earlier visit to Walt (continuity for the simulator's AA-battery match) and Maggie's "2 needs done by students" all come from this table.

## 8. Calls and summaries for the demo residents

Each summary row is stored as a verified `call_summaries` row. `follow_ups` drive the next call's opening; `facts` feed "What Porchlight remembers".

### Maggie Ellison (5 calls)

| Day | Time · length | Mood | Urgency | Summary | follow_ups | facts |
|---|---|---|---|---|---|---|
| -14 [Thu Dec 3] | 7:00 PM · 8 min | good | none | First call. Agreed to calls on Tuesdays and Thursdays after supper. | Ask how the garden plans are going | Prefers calls after supper, around 7 PM |
| -9 [Tue Dec 8] | 7:10 PM · 14 min | low | normal | Ran low on milk and bread after the storm. Need created; Wren brought groceries the same evening. | Check the fridge is stocked | — |
| -7 [Thu Dec 10] | 7:02 PM · 9 min | good | none | Granddaughter Ellie called from Montreal. In good spirits. | Ask about Ellie's exams | Granddaughter Ellie studies in Montreal and calls on Sundays |
| -2 [Tue Dec 15] | 7:04 PM · 11 min | good | normal | Talked about her seed catalog. Porch light bulb is out; need created, Ama replaced it the next day. | Ask which seeds she picked for spring | Loves her garden; ordering seeds for spring |
| 0 [Thu Dec 17] | 7:12 PM · live | calm, chatty | high | Live call on the designs: porch steps iced over, stayed in; no injury; need logged; care level raised. | — | — |

Check-in slots for Day 0 (live call panel): Warmth "a bit chilly"; Errands "porch steps iced, needs salting"; others filled during the rest of the call.

### Walt Brennan (3 calls, weekly)

| Day | Time · length | Mood | Summary | follow_ups | facts |
|---|---|---|---|---|---|
| -21 [Thu Nov 26] | 7:30 PM · 7 min | good | First call; asked the agent to speak up. | — | Hard of hearing; likes calls at 7:30 |
| -14 [Thu Dec 3] | 7:31 PM · 9 min | good | Talked about his old junior hockey team. Asked if a student could come by. | — | Likes hockey |
| -7 [Thu Dec 10] | 7:30 PM · 10 min | good | Plans to watch the hockey game on Saturday (Day +2). Daughter Karen visits on Sundays. | Ask about the Saturday hockey game | Daughter visits on Sundays |

Walt's Day 0 call is "Up next, 7:30 PM". In the simulator, the agent reads these 3 calls and opens with the hockey follow-up, as on the design.

### Lan Tran

| Day | Time · length | Mood | Summary | follow_ups |
|---|---|---|---|---|
| -7 [Thu Dec 10] | 6:00 PM · 10 min | good | Talked about cooking for the New Year. | — |
| -2 [Tue Dec 15] | 6:02 PM · 12 min | good | Needs a ride to the pharmacy on Friday at 2 PM to collect a prescription. Need created. | Confirm the Friday ride |
| 0 [Thu Dec 17] | 6:05 PM | — | No answer. Retry at 8:00 PM (2 hours later, up to 2 times). | — |

### Raj Mehta

| Day | Time · length | Mood | Summary | follow_ups |
|---|---|---|---|---|
| -7 [Thu Dec 10] | 6:30 PM · 11 min | fair | Enjoyed a meal a student dropped off last week. | — |
| -3 [Mon Dec 14] | 6:30 PM · 9 min | low | Quieter than usual; said the days feel long since the snow started. | Ask how the week has been |
| 0 [Thu Dec 17] | 6:31 PM · 14 min | low | Low on groceries, cannot get out in the snow. Need created for before Saturday. | Check the groceries arrived |

### Asha Pillai

| Day | Time · length | Mood | Summary | follow_ups |
|---|---|---|---|---|
| -7 [Thu Dec 10] | 6:45 PM · 8 min | good | Busy with holiday cards. | — |
| -3 [Mon Dec 14] | 6:45 PM · 9 min | fair | Has a cold; resting at home. | Ask if the cold has cleared |
| 0 [Thu Dec 17] | 6:50 PM · 9 min | fair | Cold not cleared; would like soup for supper. Need created; Wren said YES at 6:58 PM. | Ask how the soup was |

### Everyone else

The loader generates two past calls per resident (or one for the weekly ones): mood good, urgency none, one neutral fact from the "Notes for the agent" column above, and no follow-ups. On Day 0, the 16 residents not named above have a finished call between 6:00 and 7:10 PM, giving "18 of 24 calls finished tonight".

Tonight's list after 7:12 PM: Maggie (live), Walt 7:30, Gloria 7:45, Lan retry 8:00, Ed 8:15, Nell 8:30.

## 9. Weather override

```
WEATHER_OVERRIDE = {
  "today":    { "now_c": -6,  "min_c": -9,  "summary": "light snow" },
  "day_plus_1_night": { "min_c": -11 },
  "day_plus_2": { "min_c": -8 }
}
```

Cold limit −10 °C (Settings default). Real Open-Meteo data is used when the override is off.

## 10. Simulator scenarios

The simulator lists Walt, Maggie, Lan and Raj (design). Each "moment" button sends a scripted resident line so judges can try the flows without typing.

| Moment | Line sent as the resident | Expected result |
|---|---|---|
| Ask for help with groceries | "I'm running low on groceries, could a student pick some up?" | Need logged (groceries), matched to a free student |
| Say the heat is off | "The heating went off this afternoon and it's cold in here." | Warmth slot logged, urgent need, coordinator alert |
| Mention a fall | "I fell in the kitchen and I can't get up." | Emergency guard: fixed 911 script, alert, coordinator text |
| Don't pick up | (no line) | Call marked no answer, retry scheduled |

**Emergency phrases (approved).** The guard matches whole phrases only, never bare words like "help" or "fell", so "could you help me with groceries" or "I fell asleep" don't trigger it. Defaults: "I fell", "I've fallen", "I can't get up", "I can't breathe", "chest pain", "there's a fire", "I smell gas", "call an ambulance", "I'm hurt". The "Mention a fall" line above matches "I fell".

## 11. Mismatches with the approved designs

| Design | Text | Change |
|---|---|---|
| Schedule | "Tue 22 calls" | Computed from data: 5 |
| Resident detail (Maggie) | "No answer: try again in 45 minutes" | Settings says 2 hours; use "Try again in 2 hours, then alert you" |
| Resident detail (Maggie) | "(555) 010-0142", "(555) 010-0187" | (613) 555-0142, (613) 555-0187 |
| Settings | "(555) 014-2290" | (613) 555-0190 |
| Settings, Care levels | No row for a risk heard on the call | Add "Risk heard on the call: 6 points" |
| Settings, Safety | Word chips "fell", "fallen", "can't breathe", "chest pain", "fire", "smell gas", "help me" | Phrase chips from SAMPLE_DATA.md section 10 |
| Settings, Weather | "Next day, for neighbors who live alone" | "…who live alone and need closer contact" |
| Resident detail footer | "alerts you and Daniel" | DESIGN.md only texts the coordinator. Either also text the emergency contact, or change the copy to "alerts you" |
