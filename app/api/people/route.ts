import { NextResponse } from 'next/server';
import { readJsonBody, rejectCrossSite } from '@/lib/http/guard';
import { prisma } from '@/lib/prisma';
import { parsePersonCreateInput, PersonInputError } from '@/lib/people';

export async function GET() {
  try {
    const people = await prisma.person.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json(people);
  } catch (error) {
    console.error('Error fetching people:', error);
    return NextResponse.json({ error: 'Failed to fetch people' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const data = parsePersonCreateInput(parsed.body);

    const newPerson = await prisma.person.create({
      data,
    });
    return NextResponse.json(newPerson, { status: 201 });
  } catch (error) {
    if (error instanceof PersonInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    console.error('Error creating person:', error);
    return NextResponse.json({ error: 'Failed to create person' }, { status: 500 });
  }
}
