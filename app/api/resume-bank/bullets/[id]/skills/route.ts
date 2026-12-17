import { NextResponse } from "next/server";

import { OllamaDisabledError } from "@/lib/ollama/client";
import { prisma } from "@/lib/prisma";
import { parseIdParam, rejectCrossSite } from "@/lib/resume/http";
import { ensureSeedSkills, suggestSkills } from "@/lib/resume/skills";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Asks the local model for skill tags. Nothing is saved: you approve each suggestion. */
export async function POST(request: Request, { params }: RouteContext) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const id = await parseIdParam(params);
    if (!id) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    const bullet = await prisma.bullet.findUnique({
      where: { id },
      select: { text: true, skills: { select: { skill: { select: { name: true } } } } },
    });
    if (!bullet) return NextResponse.json({ error: "Bullet not found" }, { status: 404 });
    await ensureSeedSkills(prisma);
    const skills = await prisma.skill.findMany({ select: { id: true, name: true, aliases: true } });
    const suggestions = await suggestSkills(
      bullet.text,
      skills,
      bullet.skills.map((tag) => tag.skill.name),
    );
    return NextResponse.json({ suggestions });
  } catch (error) {
    if (error instanceof OllamaDisabledError) {
      return NextResponse.json({ error: "The local model is turned off (OLLAMA_ENABLED=0)." }, { status: 503 });
    }
    console.error("Error suggesting skills:", error);
    return NextResponse.json({ error: "The local model couldn't suggest skills. Is Ollama running?" }, { status: 502 });
  }
}
