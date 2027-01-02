import { organisationAccess } from "@/lib/organisation-access";
import { NextRequest, NextResponse } from "next/server";
import {
  createMemberOrganisation,
  listMemberOrganisations,
  validateOrganisationInput,
} from "@/lib/member-organisations-db";

export async function GET(request: NextRequest) {
  try {
    const denied = await organisationAccess(request);
    if (denied?.status === 503) return NextResponse.json({ organisations: [] });
    const data = await listMemberOrganisations();
    const samples = ["org-reiq", "org-qtu", "org-etu", "org-anmf", "org-cpa"];
    return NextResponse.json(
      denied
        ? {
            organisations: data.organisations
              .filter((org) => org.partner && !samples.includes(org.id))
              .map(({ id, name, partner }) => ({ id, name, partner })),
          }
        : data,
    );
  } catch (error) {
    return NextResponse.json(
      { message: "Unable to load organisations." },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const denied = await organisationAccess(request);
  if (denied) return denied;
  const body = (await request.json()) as unknown;
  const validated = validateOrganisationInput(body);

  if (typeof validated === "string") {
    return NextResponse.json({ message: validated }, { status: 400 });
  }

  try {
    return NextResponse.json(await createMemberOrganisation(validated), {
      status: 201,
    });
  } catch (error) {
    return NextResponse.json(
      { message: "Unable to create organisation." },
      { status: 500 },
    );
  }
}
