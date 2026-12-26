// The words that commentary-check.ts knows. A line may use only ALLOWED ones, because nobody can
// list everything that could be invented. The other lists only give a better reason.

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

/**
 * None of these adds a fact. Words that name an event, such as "wide" or "caught", are here too,
 * and are checked against the ball separately.
 */
export const ALLOWED = words(`
  a an the and but or of to for from off by with without in into on onto at as it its is was are be been being has have
  had that this these there here so not no nothing when while where who which both all just only up down out over
  more after now than what via
  ball balls delivery run runs score scores scoring scored total target chase chasing innings overs number
  batter batters bowler fielder striker nonstriker wicket wickets extra extras boundary maximum dot match end ends ended result
  bowl bowls bowled bowling deliver delivers delivered face faces faced facing hit hits hitting take takes taken taking took
  get gets getting give gives given giving concede concedes conceded conceding add adds added adding make makes made making
  collect collects collected collecting pick picks picked ran running earn earns earned
  send sends sent come comes came go goes going gone move moves moved moving reach reaches reached
  stand stands remain remains remained stay stays stayed leave leaves leaving bring brings brought bringing put puts
  see sees complete completes completed find finds found hold holds held show shows call called award awarded
  record records recorded allow allows allowed produce produces produced result results resulted resulting yield yields yielded yielding
  cost costs costing count counts counted follow follows set sets happen happens change changes unchanged
  noball bye byes legbye legbyes wide wides freehit runout lbw stumped stumping caught catch catches
  dismissed dismisses dismissal dismiss depart departs departed fall falls fell fallen lose loses lost
  win wins won winning victory tie tied seal seals sealed
`);

/** Claims about other balls, which a ball's own facts can't support. */
export const HISTORY = words(`
  again another still yet already previous previously last earlier later before next continue continues continued keep keeps
  kept keeping remaining since finally eventually consecutive successive straight streak spell sequence
  partnership pair duo opener opening debut return returns returned maiden hat-trick hattrick milestone
  century duck repeat repeats repeated once twice thrice ever never always
  back-to-back fours sixes dots boundaries rally recovery collapse momentum pressure settled new
  needs need needed needing require requires required requiring
`);

/** Kinds of delivery, shots, places, speed and the crowd: nothing that is stored. */
export const INVENTED = words(`
  yorker yorkers bouncer bouncers googly doosra slower slow full fuller short length good-length back-of-a-length seam seaming swing
  swinging inswinger outswinger spin spins spinning spinner turn turns turning leg-spin off-spin leg-break off-break cutter
  off-cutter leg-cutter arm-ball toss tossed flight flighted beamer carrom pitch pitched pitches pitching line knuckleball
  loose looped dipping
  shot shots stroke strokes drive drives drove driven driving cut cuts cutting pull pulls pulled hook hooks hooked sweep sweeps swept
  reverse-sweep flick flicks flicked glance glances glanced punch punches punched push pushes pushed nudge nudges nudged clip clips
  clipped work works worked tap taps tapped tuck tucks tucked block blocks blocked defend defends defended defence defense
  defensive loft lofts lofted slog slogs slogged heave heaves hoick edge edges edged ramp ramps scoop scoops smash smashes smashed
  slam slams slammed launch launches launched hammer hammers hammered crash crashes crashed blast blasts blasted steer steers
  steered guide guides guided dab dabs dabbed whip whips whipped lift lifts lifted chip chips chipped beat beats beaten miss misses
  missed mistime mistimes mistimed swings strokes stroked play-and-miss crunch crunches crunched thump thumps thumped strike
  strikes struck bat pad pads padded helicopter upper-cut prod prods prodded
  cover covers point gully slip slips mid-on mid-off midwicket mid-wicket square fine leg onside offside on-side off-side legside
  leg-side long-on long-off long deep behind ground gap gaps rope ropes circle infield outfield ring sweeper keeper wicketkeeper
  wicket-keeper stumps stump middle direct throw throws thrown left right high air aerial away past through towards along sky
  skied boundary-rope fence sightscreen midfield crease
  fast faster quick quicker quickly pace pacy rapid rapidly speed speeds speedy kph kmh mph express racing races raced race
  scamper scampers scampered hurry hurries hurried sprint sprints dash dashes swift swiftly sharp sharply
  crowd crowds cheer cheers cheering roar roars roaring applause applaud applauds fans spectators stadium erupts erupt silence
  silenced atmosphere delight delighted noise loud electric stunned celebrate celebrates celebration celebrations umpire umpires
  signal signals signalled
`);
