import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { readJsonBody, rejectCrossSite } from '@/lib/http/guard';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    const entries = await prisma.dataEntry.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json(entries);
  } catch (error) {
    console.error('Error fetching data entries:', error);
    return NextResponse.json({ error: 'Failed to fetch data entries' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    const { name, companyInfo, url, industry } = parsed.body as Partial<Prisma.DataEntryCreateInput>;

    if (!name || !companyInfo || !url || !industry) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const newEntry = await prisma.dataEntry.create({
      data: {
        name,
        companyInfo,
        url,
        industry,
      },
    });
    return NextResponse.json(newEntry, { status: 201 });
  } catch (error) {
    console.error('Error creating data entry:', error);
    return NextResponse.json({ error: 'Failed to create data entry' }, { status: 500 });
  }
}
