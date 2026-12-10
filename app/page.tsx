import Studio from "./studio";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Studio demo={!process.env.NVIDIA_API_KEY?.trim()} />;
}
