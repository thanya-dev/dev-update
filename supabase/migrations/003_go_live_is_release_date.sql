-- The Go-live phase is now the project's release date (drawn as a finish flag on the Gantt).
-- Copies manday.release_date into each project's Go-live phase (as a single day), then drops the column.

begin;

-- Safety copy of the current release dates (drop once everything looks right)
create table manday_release_dates_backup_20261130 as select id, release_date from manday;
alter table manday_release_dates_backup_20261130 enable row level security;

-- Projects that have a release date but no Go-live phase get one
insert into project_phases (project_id, name, color, owner, start_date, end_date, md, auto_md, position)
select m.id, 'Go-live', 'teal', '', m.release_date, m.release_date, 0, false,
       coalesce((select max(position) + 1 from project_phases p where p.project_id = m.id), 0)
from manday m
where m.release_date is not null
  and not exists (
    select 1 from project_phases p where p.project_id = m.id and p.name ~* '^\s*go[\s-]*live'
  );

-- Empty Go-live phases take the release date
update project_phases g
set start_date = m.release_date, end_date = m.release_date
from manday m
where g.project_id = m.id
  and g.name ~* '^\s*go[\s-]*live'
  and m.release_date is not null
  and g.start_date is null
  and g.end_date is null;

alter table manday drop column release_date;

commit;
