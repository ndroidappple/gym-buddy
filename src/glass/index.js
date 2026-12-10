/* The Liquid Glass kit's pieces the app uses, with the CSS they need. Loaded on demand (React.lazy),
   so the WebGL engine never weighs on Today's first paint or the workout screens. The kit's own
   files are copied verbatim and never edited: change them only by re-installing. */
import "./glass.css";
export { GlassButton } from "@/components/liquid-glass/glass-button";
export { GlassButtonGroup, GlassButtonGroupItem } from "@/components/liquid-glass/glass-button-group";
