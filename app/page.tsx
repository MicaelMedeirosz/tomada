import { cookies } from "next/headers";
import { sessionCookie, userFromToken } from "../lib/auth";
import AuthScreen from "./auth-screen";
import Studio from "./studio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function Page() {
  const user = userFromToken((await cookies()).get(sessionCookie)?.value);
  return user ? <Studio key={user.id} user={user} demo={!process.env.NVIDIA_API_KEY?.trim()} /> : <AuthScreen />;
}
