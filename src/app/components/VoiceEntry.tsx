"use client";

import dynamic from "next/dynamic";

// Keep the game engine and voice SDK out of the puzzle landing's initial scripts.
const VoiceEntry = dynamic(() => import("./VoiceHome"));

export default VoiceEntry;
