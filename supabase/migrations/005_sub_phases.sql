-- Sub-phases: a phase can sit under another phase of the same project (one level).
-- The parent's dates and work days are derived in the app from its sub-phases.
alter table project_phases
  add column parent_id bigint references project_phases(id) on delete cascade;
create index project_phases_parent_id_idx on project_phases (parent_id);
