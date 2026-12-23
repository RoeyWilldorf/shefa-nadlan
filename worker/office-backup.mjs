// Conversations and owners the office contacted: needed so that nobody gets a second first message after a restore.
// Backups made before 23 Dec 2026 don't have them.
export const outreachTables=["office_optouts","office_outbox","office_threads","office_messages","scout_listings"];
export const officeBackupTables=[
  ...outreachTables,
  "office_properties","property_prices","office_media","office_contacts","office_leads","office_work","office_marketing",
  "office_audit","office_comparables","office_visit_settings","office_visit_forms","office_prospects","office_prospect_sources",
  "office_lead_events","office_property_changes","office_deals","office_document_refs",
  "photo_folders","folder_photos",
];

// Private listings nobody touched are collected again by the scanner, so they are left out.
const only={scout_listings:" WHERE stage<>'new' OR phone<>'' OR notes<>'' OR contacted_at IS NOT NULL OR source NOT IN ('yad2','madlan')"};

export async function officeSnapshot(db,at){
  const tables=await db.batch(officeBackupTables.map(table=>db.prepare("SELECT * FROM "+table+(only[table]??""))));
  return {version:1,createdAt:at,tables:Object.fromEntries(officeBackupTables.map((name,i)=>[name,tables[i].results]))};
}
