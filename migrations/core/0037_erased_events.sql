-- Deleting a customer erased the approval of a call and left its events, and then no event could be listed any more.
-- An event of an erased approval now becomes the same tombstone that a deletion writes. Every other event stays as it is.
-- An earlier version that runs on this store needs the trigger too. Safe to run again and to renumber.
CREATE TRIGGER IF NOT EXISTS trivet_erased_approval AFTER UPDATE OF saved ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tombstone') IS NOT NULL
BEGIN
  UPDATE agent_door_events SET uri='',event=json_object('id',id,'at',json_extract(event,'$.at'),'tool',json_extract(event,'$.tool'),
      'classes',(SELECT json_group_array(CASE item.type WHEN 'object' THEN json_extract(item.value,'$.class') ELSE item.value END) FROM json_each(event,'$.classes') item),
      'outcome',CASE coalesce(json_extract(event,'$.outcome'),json_extract(event,'$.state'),'held')
        WHEN 'done' THEN 'executed' WHEN 'refused' THEN 'denied' WHEN 'rejected' THEN 'denied' WHEN 'pending' THEN 'held' WHEN 'executing' THEN 'held'
        ELSE coalesce(json_extract(event,'$.outcome'),json_extract(event,'$.state'),'held') END,
      'code',json_extract(event,'$.code'),'role',json_extract(event,'$.role'),'organisation_id',json_extract(event,'$.organisation_id'),
      'agent',json_object('id',json_extract(event,'$.actor.agent.id')),'tombstone',json_extract(NEW.saved,'$.tombstone'))
    WHERE substr(uri,-18-length(NEW.id))='/agents/approvals/'||NEW.id AND json_extract(event,'$.tombstone') IS NULL;
END;

-- The approvals that are erased already.
UPDATE agent_door_approvals SET saved=saved WHERE json_extract(saved,'$.tombstone') IS NOT NULL;

-- Restored records never pass a migration. This does the same once a backup from before it is back.
CREATE TRIGGER IF NOT EXISTS trivet_erased_approval_restored AFTER UPDATE OF import_job ON rer_portability_state
WHEN OLD.import_job IS NOT NULL AND NEW.import_job IS NULL AND OLD.applying=1
BEGIN
  UPDATE agent_door_approvals SET saved=saved WHERE json_extract(saved,'$.tombstone') IS NOT NULL;
END;
