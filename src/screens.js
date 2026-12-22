/* Every screen but Today, in one file of their own (screens-….js in the build): a launch loads only what
   Today needs, and these right after (lib/later.jsx). One file, not one each: they share most of their
   parts, and all of them have to be on the phone for the gym anyway. public/sw.js knows this file by name.
   A screen imported straight from its own file anywhere in the launch path goes back into the launch. */
export { default as Session } from "./views/Session.jsx";
export { default as Summary, OutsideSummary } from "./views/Summary.jsx";
export { default as Progress } from "./views/Progress.jsx";
export { default as Lift } from "./views/Lift.jsx";
export { default as Settings } from "./views/Settings.jsx";
export { default as ProgramEditor } from "./views/ProgramEditor.jsx";
export { default as ProgramList } from "./views/ProgramList.jsx";
export { default as Export } from "./views/Export.jsx";
export { default as AiAssistants } from "./views/AiAssistants.jsx";
export { default as Coaches } from "./views/Coaches.jsx";
export { default as Nutrition, NutritionOff } from "./views/Nutrition.jsx";
export { default as NutritionSetup } from "./components/NutritionSetup.jsx";
export { default as WeekReview } from "./components/WeekReview.jsx";
