import type { Metadata } from "next";
import FruitLink from "./components/FruitLink";
import VoiceEntry from "./components/VoiceEntry";
import { voiceAvailable } from "./lib/voiceBudget";

// This page is static. Rebuild when changing availability. The session
// route still checks the live settings before each new voice game.
export function generateMetadata(): Metadata {
  if (voiceAvailable()) return {};
  const title = "Game Orchard | Play Fruit Flight for free";
  const description =
    "Voice games are currently unavailable. Play Fruit Flight at Houseboat Studios, a free daily fruit puzzle you can solve without a microphone.";
  const image = "/video-frame-0.jpg";
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: "https://www.gameorchard.beer/",
      siteName: "Game Orchard",
      images: [{ url: image, width: 1920, height: 1088, alt: "Game Orchard's tree in a sunny meadow" }],
      locale: "en_US",
      type: "website",
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default function Page() {
  if (voiceAvailable()) return <VoiceEntry />;

  return (
    <main
      className="orchard-welcome flex flex-col items-center bg-emerald-950 bg-cover bg-center px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(6svh,env(safe-area-inset-top))] text-center text-white"
      style={{
        backgroundImage:
          "linear-gradient(180deg,rgba(4,29,29,.84),rgba(4,29,29,.62) 21%,rgba(4,29,29,.10) 38%,rgba(3,29,22,.76) 61%,#032018 100%),url(/video-frame-0.jpg)",
      }}
    >
      <header className="text-shadow-lg">
        <h1 className="text-[length:min(5rem,11vw)] font-bold leading-tight tracking-tight">
          Game Orchard!
        </h1>
        <p role="status" className="mt-2 text-base font-medium">Voice games are currently unavailable.</p>
      </header>
      <div className="orchard-spacer min-h-16 flex-1" aria-hidden="true" />
      <section aria-labelledby="puzzle" className="max-w-md pb-[4svh]">
        <p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-200">Free daily puzzle</p>
        <h2 id="puzzle" className="mt-1 text-4xl font-bold tracking-tight sm:text-5xl">Fruit Flight</h2>
        <p className="mx-auto mt-2 max-w-xs text-balance text-lg leading-snug">
          Can you put three fruits in the right order in four tries?
        </p>
        <div className="mt-5"><FruitLink primary /></div>
        <p className="mt-3 text-sm text-emerald-50">No microphone needed. Opens at Houseboat Studios.</p>
      </section>
      <footer className="text-sm">
        Made with ❤️ by{" "}
        <a href="https://github.com/callumreid" target="_blank" rel="noopener noreferrer" className="inline-block py-3 underline">🐄 cal</a>{" "}
        and{" "}
        <a href="https://github.com/kevinshen56714" target="_blank" rel="noopener noreferrer" className="inline-block py-3 underline">🐈 kev</a>
      </footer>
    </main>
  );
}
