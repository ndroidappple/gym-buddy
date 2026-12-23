/* How lifts compare in strength, for a first guess at a lift never logged (src/lib/startWeight.js).
   Rules of thumb, not measurements: bodies, machines and pulleys differ, so a guess built on these is
   always marked as one, leans light, and gives way to the first set logged.

   Each lift: [group, pattern, equipment, ratio]. The ratio is its estimated 1-rep max against the group's
   base lift, in the numbers people log: dumbbells per hand, cables and machines by the stack, and the
   whole load (bodyweight plus any added) for `body` lifts. Lifts are only compared within a group.

   Left out on purpose, so they never give or get a guess:
   - Smith machines and plate-loaded ones (leg press, hack squat, T-bar): some people log the plates, some
     add the bar or the sled, so the same effort can be 30 lb or 100.
   - Lifts done on very different equipment under one name (preacher curl, shrugs,
     rear delt fly, pullover). */
export const RATIOS = {
  // Pressing, against the flat barbell bench
  "Flat Barbell Bench Press": ["press", "chest press", "bar", 1],
  "Incline Barbell Press": ["press", "chest press", "bar", 0.8],
  "Decline Press": ["press", "chest press", "bar", 1],
  "Close-Grip Bench Press": ["press", "chest press", "bar", 0.85],
  "Flat DB Press": ["press", "chest press", "db", 0.4],
  "Incline DB Press": ["press", "chest press", "db", 0.34],
  "Chest Press (Machine)": ["press", "chest press", "stack", 0.95],
  "Dips (Chest Lean)": ["press", "dip", "body", 1.2],
  "Dips (Upright)": ["press", "dip", "body", 1.2],
  "Overhead Press (Barbell)": ["press", "overhead press", "bar", 0.62],
  "Seated DB Shoulder Press": ["press", "overhead press", "db", 0.27],
  "Arnold Press": ["press", "overhead press", "db", 0.23],
  // Chest isolation, against the pec deck
  "Machine Pec Dec": ["fly", "fly", "stack", 1],
  "Cable Fly (Low to High)": ["fly", "cable fly", "stack", 0.2],
  "Cable Fly (High to Low)": ["fly", "cable fly", "stack", 0.25],
  "Cable Crossover": ["fly", "cable fly", "stack", 0.25],
  // Triceps isolation, against the bar pushdown
  "Tricep Pushdown (Bar)": ["triceps", "pushdown", "stack", 1],
  "Tricep Pushdown (Rope)": ["triceps", "pushdown", "stack", 0.85],
  "Overhead Tricep Extension": ["triceps", "extension", "stack", 0.7],
  "Single-Arm Cable Extension": ["triceps", "extension", "stack", 0.35],
  // Pulling, against the wide pulldown
  "Lat Pulldown (Wide Grip)": ["pull", "vertical", "stack", 1],
  "Lat Pulldown (Neutral Grip)": ["pull", "vertical", "stack", 1.03],
  "Lat Pulldown (Underhand)": ["pull", "vertical", "stack", 1.03],
  "Pull-Up": ["pull", "vertical", "body", 1.07],
  "Chin-Up": ["pull", "vertical", "body", 1.12],
  "Seated Cable Row (Close Grip)": ["pull", "row", "stack", 0.95],
  "Seated Row (Machine)": ["pull", "row", "stack", 0.9],
  "Barbell Row": ["pull", "row", "bar", 0.9],
  "Single-Arm DB Row": ["pull", "row", "db", 0.42],
  "Straight-Arm Pulldown": ["pull", "straight-arm", "stack", 0.48],
  "Face Pulls": ["pull", "face pull", "stack", 0.42],
  // Curls, against the barbell curl
  "Barbell Curl": ["curl", "curl", "bar", 1],
  "EZ-Bar Curl": ["curl", "curl", "bar", 0.97],
  "Cable Curl": ["curl", "curl", "stack", 0.9],
  "Seated DB Curl": ["curl", "curl", "db", 0.42],
  "Incline DB Curl": ["curl", "curl", "db", 0.37],
  "Concentration Curl": ["curl", "curl", "db", 0.38],
  "Hammer Curl": ["curl", "hammer", "db", 0.47],
  "Rope Hammer Curl": ["curl", "hammer", "stack", 0.9],
  "Reverse Curl": ["curl", "reverse", "bar", 0.6],
  // Side and front delts, against the dumbbell lateral raise
  "Lateral Raise (DB)": ["raise", "lateral", "db", 1],
  "Lateral Raise (Cable)": ["raise", "lateral", "stack", 0.75],
  "Front Raise": ["raise", "front", "db", 1],
  "Cable Y-Raise": ["raise", "y", "stack", 0.6],
  // Squats and lunges, against the back squat (dumbbells per hand for lunges)
  "Back Squat": ["squat", "squat", "bar", 1],
  "Front Squat": ["squat", "squat", "bar", 0.8],
  "Goblet Squat": ["squat", "squat", "db", 0.33],
  "Bulgarian Split Squat": ["squat", "lunge", "db", 0.17],
  "Walking Lunge": ["squat", "lunge", "db", 0.17],
  "Step-Up": ["squat", "lunge", "db", 0.15],
  // Hinges, against the deadlift
  "Deadlift": ["hinge", "hinge", "bar", 1],
  "Romanian Deadlift": ["hinge", "hinge", "bar", 0.7],
  "Good Morning": ["hinge", "good morning", "bar", 0.38],
  "Hip Thrust": ["hinge", "thrust", "bar", 0.85],
  // Leg machines, each only against its own kind
  "Leg Curl": ["leg curl", "leg curl", "stack", 1],
  "Seated Leg Curl": ["leg curl", "leg curl", "stack", 1.03],
  "Lying Leg Curl": ["leg curl", "leg curl", "stack", 0.85],
  "Leg Extension": ["leg extension", "leg extension", "stack", 1],
  "Leg Adduction": ["hips", "hips", "stack", 1],
  "Leg Abduction": ["hips", "hips", "stack", 0.9],
};

/** A new lifter's estimated 1-rep max on each group's base lift, as a share of bodyweight. Set low on
    purpose: it's for someone with nothing similar logged, and too light costs one easy set. */
export const NOVICE = { press: 0.42, fly: 0.3, triceps: 0.25, pull: 0.5, curl: 0.2, raise: 0.06, squat: 0.5, hinge: 0.6, "leg curl": 0.3, "leg extension": 0.35, hips: 0.4 };

/** An empty Olympic bar. The barbell lifts done with one can't start under it. */
export const BAR = 45;
export const FULL_BAR = new Set(["Flat Barbell Bench Press", "Incline Barbell Press", "Decline Press", "Close-Grip Bench Press", "Overhead Press (Barbell)",
  "Barbell Row", "Back Squat", "Front Squat", "Deadlift", "Romanian Deadlift", "Good Morning", "Hip Thrust"]);
