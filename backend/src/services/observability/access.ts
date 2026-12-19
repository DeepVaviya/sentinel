export async function permitted(
  project: string,
  organization: string,
  bound: string,
  member: (project: string, organization: string) => Promise<boolean>,
) {
  return (
    /^[0-9a-f]{24}$/.test(project) &&
    project === bound &&
    !!organization &&
    (await member(project, organization))
  );
}
