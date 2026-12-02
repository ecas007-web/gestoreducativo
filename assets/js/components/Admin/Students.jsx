import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../config.jsx';
import { mostrarToast, resolverSiguienteCurso } from '../../utils.jsx';
import { useAuth } from '../../AuthContext.jsx';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { saveAs } from 'file-saver';
import * as XLSX from 'xlsx';

export const StudentsManager = () => {
    const { profile } = useAuth();
    const isAdmin = profile?.rol === 'admin';
    const [rawStudents, setRawStudents] = useState([]);
    const [matriculas, setMatriculas] = useState([]);
    const [confirmations, setConfirmations] = useState([]);
    const [courses, setCourses] = useState([]);
    const [years, setYears] = useState([]);
    const [activeYear, setActiveYear] = useState(null);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState(null);

    // Estado para Modal de Prematrícula Masiva
    const [showPromoModal, setShowPromoModal] = useState(false);
    const [promoSourceYearId, setPromoSourceYearId] = useState('');
    const [promoTargetYearId, setPromoTargetYearId] = useState('');
    const [promoCourseFilter, setPromoCourseFilter] = useState('');
    const [promoCupoFilter, setPromoCupoFilter] = useState('');
    const [promoQuery, setPromoQuery] = useState('');
    const [promoSelected, setPromoSelected] = useState({});
    const [promoTargetCourses, setPromoTargetCourses] = useState({});
    const [processingPromo, setProcessingPromo] = useState(false);

    const [formData, setFormData] = useState({
        id: null, matricula_id: null, nombres: '', apellidos: '', tipo_documento: 'RC', numero_documento: '',
        curso_id: '', anio_academico_id: '', fecha_nac: '', sexo: '', lugar_nacimiento: '',
        direccion: '', correo: '', telefono: '', celular: '', eps: '', tipo_sangre: '',
        documento_padre: '', nombre_padre: '', ocupacion_padre: '', telefono_padre: '',
        nombre_madre: '', documento_madre: '', ocupacion_madre: '', telefono_madre: '',
        religion: '', debilidades: '', fortalezas: '', estado: 'activo'
    });
    const [filters, setFilters] = useState({ query: '', courseId: '', status: '', anioId: '', estado: '' });
    const [generatingCert, setGeneratingCert] = useState(null);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        setLoading(true);
        try {
            const [stRes, matRes, crRes, anRes, confRes] = await Promise.all([
                supabase.from('estudiantes').select('*, cursos(id, nombre)').order('apellidos'),
                supabase.from('estudiante_matriculas').select('*, cursos(id, nombre), anios_academicos(id, anio, estado)'),
                supabase.from('cursos').select('*').order('nombre'),
                supabase.from('anios_academicos').select('*').order('anio', { ascending: false }),
                supabase.from('estudiante_confirmacion_cupo').select('*')
            ]);

            const loadedYears = anRes.data || [];
            const currentActive = loadedYears.find(y => y.estado) || loadedYears[0] || null;

            setRawStudents(stRes.data || []);
            setMatriculas(matRes.data || []);
            setCourses(crRes.data || []);
            setYears(loadedYears);
            setConfirmations(confRes.data || []);
            setActiveYear(currentActive);

            setFilters(prev => ({
                ...prev,
                anioId: prev.anioId !== '' ? prev.anioId : (currentActive?.id || '')
            }));
        } catch (err) {
            mostrarToast('Error al cargar estudiantes: ' + err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    // Construye el listado de estudiantes según el año académico seleccionado en el filtro
    const students = useMemo(() => {
        const yearsMap = years.reduce((acc, y) => { acc[y.id] = y; return acc; }, {});
        const coursesMap = courses.reduce((acc, c) => { acc[c.id] = c; return acc; }, {});

        if (filters.anioId) {
            // Matrículas explícitas de este año
            const matsForYear = matriculas.filter(m => m.anio_academico_id === filters.anioId);
            const matByStudentId = {};
            matsForYear.forEach(m => { matByStudentId[m.estudiante_id] = m; });

            // Estudiantes que ya tienen matrícula en cualquier año (para saber si hace falta respaldo)
            const studentsList = [];

            rawStudents.forEach(st => {
                const mat = matByStudentId[st.id];
                if (mat) {
                    const cursoObj = mat.cursos || coursesMap[mat.curso_id] || null;
                    const anioObj = mat.anios_academicos || yearsMap[mat.anio_academico_id] || null;
                    studentsList.push({
                        ...st,
                        matricula_id: mat.id,
                        curso_id: mat.curso_id,
                        cursos: cursoObj,
                        anio_academico_id: mat.anio_academico_id,
                        anio_nombre: anioObj?.anio || '',
                        estado: mat.estado || 'activo'
                    });
                } else if (st.anio_academico_id === filters.anioId) {
                    // Respaldo para registros previos aún no migrados en estudiante_matriculas
                    const anioObj = yearsMap[st.anio_academico_id] || null;
                    studentsList.push({
                        ...st,
                        matricula_id: null,
                        cursos: st.cursos || coursesMap[st.curso_id] || null,
                        anio_nombre: anioObj?.anio || '',
                        estado: st.estado || 'activo'
                    });
                }
            });

            return studentsList;
        }

        // Si se selecciona "Todos los Años", mostrar cada estudiante con su matrícula más reciente
        return rawStudents.map(st => {
            const stMats = matriculas
                .filter(m => m.estudiante_id === st.id)
                .sort((a, b) => {
                    const anioA = a.anios_academicos?.anio || yearsMap[a.anio_academico_id]?.anio || 0;
                    const anioB = b.anios_academicos?.anio || yearsMap[b.anio_academico_id]?.anio || 0;
                    return anioB - anioA;
                });

            const latestMat = stMats[0];
            if (latestMat) {
                const cursoObj = latestMat.cursos || coursesMap[latestMat.curso_id] || null;
                const anioObj = latestMat.anios_academicos || yearsMap[latestMat.anio_academico_id] || null;
                return {
                    ...st,
                    matricula_id: latestMat.id,
                    curso_id: latestMat.curso_id,
                    cursos: cursoObj,
                    anio_academico_id: latestMat.anio_academico_id,
                    anio_nombre: anioObj?.anio || '',
                    estado: latestMat.estado || 'activo'
                };
            }

            const anioObj = yearsMap[st.anio_academico_id] || null;
            return {
                ...st,
                matricula_id: null,
                cursos: st.cursos || coursesMap[st.curso_id] || null,
                anio_nombre: anioObj?.anio || '',
                estado: st.estado || 'activo'
            };
        });
    }, [rawStudents, matriculas, years, courses, filters.anioId]);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            const {
                id: studentId,
                matricula_id: matriculaId,
                curso_id,
                anio_academico_id,
                estado: estadoMatricula,
                ...personalFields
            } = formData;

            const estadoTablaEstudiantes = estadoMatricula === 'retirado' ? 'retirado' : 'activo';

            const studentPayload = {
                ...personalFields,
                curso_id: curso_id || null,
                anio_academico_id: anio_academico_id || null,
                estado: estadoTablaEstudiantes
            };

            Object.keys(studentPayload).forEach(key => {
                if (studentPayload[key] === '') studentPayload[key] = null;
            });

            let targetStudentId = studentId;

            if (studentId) {
                // Si se edita un año histórico distinto al activo, preservamos curso_id/anio_academico_id vigentes en estudiantes si ya tiene matrícula en el año activo
                const hasActiveYearMat = activeYear && anio_academico_id !== activeYear.id &&
                    matriculas.some(m => m.estudiante_id === studentId && m.anio_academico_id === activeYear.id);

                if (hasActiveYearMat) {
                    delete studentPayload.curso_id;
                    delete studentPayload.anio_academico_id;
                    delete studentPayload.estado;
                }

                const { error } = await supabase.from('estudiantes').update(studentPayload).eq('id', studentId);
                if (error) throw error;
            } else {
                const { data: inserted, error } = await supabase
                    .from('estudiantes')
                    .insert([studentPayload])
                    .select()
                    .single();
                if (error) throw error;
                targetStudentId = inserted.id;
            }

            // Sincronizar matrícula del año seleccionado en estudiante_matriculas
            if (targetStudentId && anio_academico_id && curso_id) {
                if (matriculaId) {
                    const { error: matErr } = await supabase
                        .from('estudiante_matriculas')
                        .update({
                            anio_academico_id,
                            curso_id,
                            estado: estadoMatricula || 'activo'
                        })
                        .eq('id', matriculaId);
                    if (matErr) throw matErr;
                } else {
                    const { error: matErr } = await supabase
                        .from('estudiante_matriculas')
                        .upsert([{
                            estudiante_id: targetStudentId,
                            anio_academico_id,
                            curso_id,
                            estado: estadoMatricula || 'activo'
                        }], { onConflict: 'estudiante_id,anio_academico_id' });
                    if (matErr) throw matErr;
                }
            }

            mostrarToast('Estudiante guardado correctamente', 'success');
            setShowModal(false);
            await loadData();
        } catch (err) {
            mostrarToast(err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const handleConfirmDelete = async (mode = 'all') => {
        if (!deleteTarget) return;
        setLoading(true);
        try {
            if (mode === 'matricula' && deleteTarget.matricula_id) {
                const { error } = await supabase
                    .from('estudiante_matriculas')
                    .delete()
                    .eq('id', deleteTarget.matricula_id);
                if (error) throw error;
                mostrarToast('Matrícula del año eliminada correctamente', 'success');
            } else {
                const { error } = await supabase
                    .from('estudiantes')
                    .delete()
                    .eq('id', deleteTarget.id);
                if (error) throw error;
                mostrarToast('Estudiante eliminado correctamente', 'success');
            }
            setDeleteTarget(null);
            await loadData();
        } catch (err) {
            mostrarToast('Error al eliminar: ' + err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    // ========================================================================
    // LÓGICA DE PREMATRÍCULA MASIVA
    // ========================================================================
    const handleOpenPromoModal = () => {
        const sortedAsc = [...years].sort((a, b) => a.anio - b.anio);
        let defaultSource = '';
        let defaultTarget = '';

        if (activeYear) {
            const nextY = sortedAsc.find(y => y.anio === activeYear.anio + 1);
            const prevY = sortedAsc.find(y => y.anio === activeYear.anio - 1);
            if (nextY) {
                defaultSource = activeYear.id;
                defaultTarget = nextY.id;
            } else if (prevY) {
                defaultSource = prevY.id;
                defaultTarget = activeYear.id;
            } else {
                defaultSource = activeYear.id;
                defaultTarget = sortedAsc[sortedAsc.length - 1]?.id || '';
            }
        } else if (sortedAsc.length >= 2) {
            defaultSource = sortedAsc[sortedAsc.length - 2].id;
            defaultTarget = sortedAsc[sortedAsc.length - 1].id;
        }

        setPromoSourceYearId(defaultSource);
        setPromoTargetYearId(defaultTarget);
        setPromoCourseFilter('');
        setPromoCupoFilter('');
        setPromoQuery('');
        setShowPromoModal(true);
    };

    // Lista de candidatos del año origen para la prematrícula masiva
    const promoCandidates = useMemo(() => {
        if (!promoSourceYearId) return [];
        const coursesMap = courses.reduce((acc, c) => { acc[c.id] = c; return acc; }, {});
        const targetYearObj = years.find(y => y.id === promoTargetYearId);

        const sourceMats = matriculas.filter(m => m.anio_academico_id === promoSourceYearId && m.estado !== 'retirado');
        const sourceMatMap = {};
        sourceMats.forEach(m => { sourceMatMap[m.estudiante_id] = m; });

        const targetMats = matriculas.filter(m => m.anio_academico_id === promoTargetYearId);
        const targetMatMap = {};
        targetMats.forEach(m => { targetMatMap[m.estudiante_id] = m; });

        const list = [];
        rawStudents.forEach(st => {
            const sMat = sourceMatMap[st.id];
            const isFallbackSource = !sMat && st.anio_academico_id === promoSourceYearId && st.estado !== 'retirado';
            if (!sMat && !isFallbackSource) return;

            const currentCursoId = sMat ? sMat.curso_id : st.curso_id;
            const currentCurso = (sMat && sMat.cursos) || coursesMap[currentCursoId] || st.cursos || null;
            const { nextCourse, isGraduating } = resolverSiguienteCurso(currentCurso?.nombre, courses);

            const existingTargetMat = targetMatMap[st.id] || null;
            const existingTargetCourse = existingTargetMat
                ? (existingTargetMat.cursos || coursesMap[existingTargetMat.curso_id])
                : null;

            const cupoRec = targetYearObj
                ? confirmations.find(c => c.estudiante_id === st.id && Number(c.anio) === Number(targetYearObj.anio))
                : null;

            list.push({
                id: st.id,
                nombres: st.nombres,
                apellidos: st.apellidos,
                tipo_documento: st.tipo_documento,
                numero_documento: st.numero_documento,
                source_matricula_id: sMat?.id || null,
                source_curso_id: currentCursoId,
                source_curso_nombre: currentCurso?.nombre || 'Sin asignar',
                source_estado: sMat?.estado || st.estado || 'activo',
                suggested_target_id: isGraduating ? 'GRADUAR' : (nextCourse?.id || ''),
                is_graduating_default: isGraduating,
                already_in_target: Boolean(existingTargetMat),
                target_existing_course_nombre: existingTargetCourse?.nombre || '',
                cupo_estado: cupoRec ? cupoRec.estado : 'sin_responder'
            });
        });

        return list.sort((a, b) => (a.apellidos || '').localeCompare(b.apellidos || ''));
    }, [promoSourceYearId, promoTargetYearId, matriculas, rawStudents, courses, years, confirmations]);

    // Inicializar selección y cursos sugeridos cuando cambian los candidatos o años en el modal
    useEffect(() => {
        if (!showPromoModal) return;
        const nextTargets = {};
        const nextSelected = {};
        promoCandidates.forEach(c => {
            nextTargets[c.id] = c.suggested_target_id;
            // Pre-seleccionar automáticamente los que aún no están en el año destino y no desistieron explícitamente del cupo
            const eligibleByDefault = !c.already_in_target && c.source_estado !== 'graduado' && c.cupo_estado !== 'no confirmado' && Boolean(c.suggested_target_id);
            nextSelected[c.id] = eligibleByDefault;
        });
        setPromoTargetCourses(nextTargets);
        setPromoSelected(nextSelected);
    }, [promoCandidates, showPromoModal]);

    const filteredPromoCandidates = useMemo(() => {
        return promoCandidates.filter(c => {
            const fullName = `${c.nombres || ''} ${c.apellidos || ''} ${c.numero_documento || ''}`.toLowerCase();
            const matchesQ = !promoQuery || fullName.includes(promoQuery.toLowerCase());
            const matchesCourse = !promoCourseFilter || c.source_curso_id === promoCourseFilter;
            const matchesCupo = !promoCupoFilter ||
                (promoCupoFilter === 'pendientes_destino' ? !c.already_in_target : c.cupo_estado === promoCupoFilter);
            return matchesQ && matchesCourse && matchesCupo;
        });
    }, [promoCandidates, promoQuery, promoCourseFilter, promoCupoFilter]);

    const handleToggleAllPromo = (checked) => {
        const updated = { ...promoSelected };
        filteredPromoCandidates.forEach(c => {
            updated[c.id] = checked;
        });
        setPromoSelected(updated);
    };

    const handleProcessPreMatricula = async () => {
        if (!promoSourceYearId || !promoTargetYearId) {
            return mostrarToast('Selecciona el año origen y el año destino', 'warning');
        }
        if (promoSourceYearId === promoTargetYearId) {
            return mostrarToast('El año origen y el año destino deben ser diferentes', 'error');
        }

        const chosen = promoCandidates.filter(c => promoSelected[c.id]);
        if (chosen.length === 0) {
            return mostrarToast('Selecciona al menos un estudiante para procesar', 'warning');
        }

        const sinDestino = chosen.filter(c => !promoTargetCourses[c.id]);
        if (sinDestino.length > 0) {
            return mostrarToast(`Asigna un grado destino o acción para todos los estudiantes seleccionados (${sinDestino.length} sin asignar)`, 'error');
        }

        setProcessingPromo(true);
        try {
            const sourceYearObj = years.find(y => y.id === promoSourceYearId);
            const targetYearObj = years.find(y => y.id === promoTargetYearId);

            // 1. Asegurar que todos los seleccionados conserven su fila histórica en el año origen
            const sourceUpserts = chosen
                .filter(c => c.source_curso_id)
                .map(c => ({
                    estudiante_id: c.id,
                    anio_academico_id: promoSourceYearId,
                    curso_id: c.source_curso_id,
                    estado: promoTargetCourses[c.id] === 'GRADUAR' ? 'graduado' : 'promovido'
                }));

            if (sourceUpserts.length > 0) {
                const { error: srcErr } = await supabase
                    .from('estudiante_matriculas')
                    .upsert(sourceUpserts, { onConflict: 'estudiante_id,anio_academico_id' });
                if (srcErr) throw srcErr;
            }

            // 2. Insertar/actualizar matrículas del nuevo año para quienes pasan a un grado del jardín
            const toEnrollInTarget = chosen.filter(c => promoTargetCourses[c.id] && promoTargetCourses[c.id] !== 'GRADUAR');
            const graduatedCount = chosen.length - toEnrollInTarget.length;

            if (toEnrollInTarget.length > 0) {
                const targetUpserts = toEnrollInTarget.map(c => ({
                    estudiante_id: c.id,
                    anio_academico_id: promoTargetYearId,
                    curso_id: promoTargetCourses[c.id],
                    estado: 'activo'
                }));

                const { error: tgtErr } = await supabase
                    .from('estudiante_matriculas')
                    .upsert(targetUpserts, { onConflict: 'estudiante_id,anio_academico_id' });
                if (tgtErr) throw tgtErr;

                // Sincronizar columnas actuales en tabla estudiantes si el año destino es igual o posterior al origen
                if (!sourceYearObj || !targetYearObj || targetYearObj.anio >= sourceYearObj.anio) {
                    await Promise.all(
                        toEnrollInTarget.map(c =>
                            supabase
                                .from('estudiantes')
                                .update({
                                    curso_id: promoTargetCourses[c.id],
                                    anio_academico_id: promoTargetYearId,
                                    estado: 'activo'
                                })
                                .eq('id', c.id)
                        )
                    );
                }
            }

            mostrarToast(
                `Prematrícula exitosa: ${toEnrollInTarget.length} matriculado(s) en ${targetYearObj?.anio || 'año destino'}${graduatedCount > 0 ? ` y ${graduatedCount} marcado(s) como graduado(s)` : ''}.`,
                'success'
            );
            setShowPromoModal(false);
            setFilters(prev => ({ ...prev, anioId: promoTargetYearId }));
            await loadData();
        } catch (err) {
            console.error(err);
            mostrarToast('Error en prematrícula masiva: ' + err.message, 'error');
        } finally {
            setProcessingPromo(false);
        }
    };

    const filteredStudents = students.filter(s => {
        const name = (s.nombres || '') + ' ' + (s.apellidos || '');
        const doc = s.numero_documento || '';
        const matchesQuery = (name + doc).toLowerCase().includes(filters.query.toLowerCase());
        const matchesCourse = !filters.courseId || s.curso_id == filters.courseId;
        const matchesRegStatus = !filters.status || (filters.status === 'complete' ? s.registro_completo : !s.registro_completo);
        const matchesEstado = !filters.estado || s.estado === filters.estado;
        return matchesQuery && matchesCourse && matchesRegStatus && matchesEstado;
    });

    const handleOpenModal = (student = null) => {
        if (student) {
            setFormData({
                id: student.id,
                matricula_id: student.matricula_id || null,
                nombres: student.nombres || '',
                apellidos: student.apellidos || '',
                tipo_documento: student.tipo_documento || 'RC',
                numero_documento: student.numero_documento || '',
                curso_id: student.curso_id || '',
                anio_academico_id: student.anio_academico_id || filters.anioId || activeYear?.id || '',
                fecha_nac: student.fecha_nac || '',
                sexo: student.sexo || '',
                lugar_nacimiento: student.lugar_nacimiento || '',
                direccion: student.direccion || '',
                correo: student.correo || '',
                telefono: student.telefono || '',
                celular: student.celular || '',
                eps: student.eps || '',
                tipo_sangre: student.tipo_sangre || '',
                documento_padre: student.documento_padre || '',
                nombre_padre: student.nombre_padre || '',
                ocupacion_padre: student.ocupacion_padre || '',
                telefono_padre: student.telefono_padre || '',
                nombre_madre: student.nombre_madre || '',
                documento_madre: student.documento_madre || '',
                ocupacion_madre: student.ocupacion_madre || '',
                telefono_madre: student.telefono_madre || '',
                religion: student.religion || '',
                debilidades: student.debilidades || '',
                fortalezas: student.fortalezas || '',
                estado: student.estado || 'activo'
            });
        } else {
            setFormData({
                id: null, matricula_id: null, nombres: '', apellidos: '', tipo_documento: 'RC', numero_documento: '',
                curso_id: '', anio_academico_id: filters.anioId || activeYear?.id || '', fecha_nac: '', sexo: '', lugar_nacimiento: '',
                direccion: '', correo: '', telefono: '', celular: '', eps: '', tipo_sangre: '',
                documento_padre: '', nombre_padre: '', ocupacion_padre: '', telefono_padre: '',
                nombre_madre: '', documento_madre: '', ocupacion_madre: '', telefono_madre: '',
                religion: '', debilidades: '', fortalezas: '', estado: 'activo'
            });
        }
        setShowModal(true);
    };

    const generateCertificate = async (student) => {
        setGeneratingCert(student.id);
        try {
            const response = await fetch('/plantillas/plantilla_certificado.docx');
            if (!response.ok) throw new Error('No se pudo cargar la plantilla del certificado');

            const content = await response.arrayBuffer();
            const zip = new PizZip(content);
            const doc = new Docxtemplater(zip, {
                paragraphLoop: true,
                linebreaks: true,
                delimiters: { start: '%', end: '%' }
            });

            const fechaActual = new Date().toLocaleDateString('es-ES', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric'
            });

            const anioCertificado =
                student.anio_nombre ||
                years.find(y => y.id === student.anio_academico_id)?.anio ||
                activeYear?.anio ||
                new Date().getFullYear();

            const data = {
                'apellidos y nombre': `${student.apellidos} ${student.nombres}`.toUpperCase(),
                'documento': `${student.tipo_documento} ${student.numero_documento}`,
                'grado': student.cursos?.nombre || 'N/A',
                'año': anioCertificado,
                'fecha actual': fechaActual
            };

            doc.render(data);

            const out = doc.getZip().generate({
                type: 'blob',
                mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            });

            saveAs(out, `Certificado_${student.apellidos}_${student.nombres}_${anioCertificado}.docx`);
            mostrarToast(`Certificado ${anioCertificado} generado correctamente`, 'success');
        } catch (err) {
            console.error(err);
            mostrarToast('Error al generar el certificado: ' + err.message, 'error');
        } finally {
            setGeneratingCert(null);
        }
    };

    const exportToExcel = () => {
        if (filteredStudents.length === 0) {
            mostrarToast('No hay datos para exportar', 'warning');
            return;
        }

        const dataToExport = filteredStudents.map(s => ({
            'Año Académico': s.anio_nombre || '',
            'Nombres': s.nombres,
            'Apellidos': s.apellidos,
            'Tipo Documento': s.tipo_documento,
            'Número Documento': s.numero_documento,
            'Curso': s.cursos?.nombre || 'Sin asignar',
            'Estado Matrícula': s.estado || 'activo',
            'Fecha Nacimiento': s.fecha_nac ? new Date(s.fecha_nac).toLocaleDateString() : '',
            'Sexo': s.sexo === 'M' ? 'Masculino' : s.sexo === 'F' ? 'Femenino' : 'N/A',
            'Lugar Nacimiento': s.lugar_nacimiento,
            'Dirección': s.direccion,
            'Correo': s.correo,
            'Teléfono': s.telefono,
            'Celular': s.celular,
            'EPS': s.eps,
            'Tipo Sangre': s.tipo_sangre,
            'Religión': s.religion,
            'Documento Padre': s.documento_padre,
            'Nombre Padre': s.nombre_padre,
            'Ocupación Padre': s.ocupacion_padre,
            'Teléfono Padre': s.telefono_padre,
            'Documento Madre': s.documento_madre,
            'Nombre Madre': s.nombre_madre,
            'Ocupación Madre': s.ocupacion_madre,
            'Teléfono Madre': s.telefono_madre,
            'Debilidades': s.debilidades,
            'Fortalezas': s.fortalezas,
            'Registro Completo': s.registro_completo ? 'Sí' : 'No'
        }));

        const worksheet = XLSX.utils.json_to_sheet(dataToExport);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Estudiantes");

        XLSX.writeFile(workbook, "Estudiantes.xlsx");
        mostrarToast('Exportación a Excel exitosa', 'success');
    };

    const getEstadoBadgeClass = (estado) => {
        switch (estado) {
            case 'retirado': return 'badge-error';
            case 'promovido': return 'badge-primary';
            case 'graduado': return 'badge-warning';
            default: return 'badge-success';
        }
    };

    const selectedPromoCount = promoCandidates.filter(c => promoSelected[c.id]).length;
    const allFilteredSelected = filteredPromoCandidates.length > 0 && filteredPromoCandidates.every(c => promoSelected[c.id]);

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h2 className="text-xl md:text-3xl font-black text-slate-800 leading-tight">Gestión de Estudiantes</h2>
                    <p className="text-slate-500 text-sm md:text-base font-medium">Administra los perfiles e historial de matrículas por año académico.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button onClick={exportToExcel} className="btn bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center gap-2">
                        <span className="material-symbols-outlined">download</span> Exportar Excel
                    </button>
                    {isAdmin && (
                        <>
                            <button onClick={handleOpenPromoModal} className="btn bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center gap-2 shadow-md shadow-indigo-200">
                                <span className="material-symbols-outlined">move_up</span> Prematrícula Masiva
                            </button>
                            <button onClick={() => handleOpenModal()} className="btn btn-primary flex items-center justify-center gap-2">
                                <span className="material-symbols-outlined">person_add</span> Pre-registrar Estudiante
                            </button>
                        </>
                    )}
                </div>
            </div>

            <div className="card flex flex-col md:flex-row gap-4 flex-wrap">
                <div className="flex-1 min-w-[200px]">
                    <input type="text" className="form-input" placeholder="Buscar por nombre o documento..." value={filters.query} onChange={e => setFilters({ ...filters, query: e.target.value })} />
                </div>
                <select className="form-input md:w-44" value={filters.anioId} onChange={e => setFilters({ ...filters, anioId: e.target.value })}>
                    <option value="">Todos los Años</option>
                    {years.map(y => <option key={y.id} value={y.id}>{y.anio} {y.estado ? '(Activo)' : ''}</option>)}
                </select>
                <select className="form-input md:w-64" value={filters.courseId} onChange={e => setFilters({ ...filters, courseId: e.target.value })}>
                    <option value="">Todos los Cursos</option>
                    {courses.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
                <select className="form-input md:w-56" value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}>
                    <option value="">Todos los Registros</option>
                    <option value="pending">Pre-registro</option>
                    <option value="complete">Completo</option>
                </select>
                <select className="form-input md:w-48" value={filters.estado} onChange={e => setFilters({ ...filters, estado: e.target.value })}>
                    <option value="">Todos los Estados</option>
                    <option value="activo">Activo</option>
                    <option value="promovido">Promovido</option>
                    <option value="graduado">Graduado</option>
                    <option value="retirado">Retirado</option>
                </select>
            </div>

            <div className="text-lg font-bold text-slate-700 px-1 text-right">
                Total encontrados: {filteredStudents.length}
            </div>

            <div className="card p-0 overflow-hidden">
                <div className="table-wrapper overflow-x-auto">
                    <table className="data-table whitespace-nowrap">
                        <thead>
                            <tr>
                                <th className="text-left sticky right-0 bg-white z-10 shadow-[-2px_0_5px_rgba(0,0,0,0.05)] px-8">Acciones</th>
                                <th className="sticky left-0 bg-white z-10 shadow-[2px_0_5px_rgba(0,0,0,0.05)]">Estudiante</th>
                                <th>Identificación</th>
                                <th>Curso / Año</th>
                                <th>Datos Personales</th>
                                <th>Contacto</th>
                                <th>Padre</th>
                                <th>Madre</th>
                                <th>Reg. Perfil</th>
                                <th>Estado</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredStudents.map(s => (
                                <tr key={`${s.id}-${s.anio_academico_id || 'base'}`}>
                                    <td className="text-left sticky right-0 bg-white z-10 shadow-[-2px_0_5px_rgba(0,0,0,0.05)] px-8">
                                        <div className="flex justify-start gap-6">
                                            <button
                                                onClick={() => generateCertificate(s)}
                                                className={`btn btn-ghost text-emerald-600 hover:bg-emerald-50 w-12 h-12 md:w-16 md:h-16 p-0 flex items-center justify-center rounded-2xl transition-all shadow-sm border border-emerald-100 ${generatingCert === s.id ? 'animate-pulse' : ''}`}
                                                title={`Generar Certificado ${s.anio_nombre || ''}`}
                                                disabled={generatingCert === s.id}
                                            >
                                                {generatingCert === s.id ? (
                                                    <span className="w-8 h-8 md:w-12 md:h-12 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></span>
                                                ) : (
                                                    <span className="material-symbols-outlined !text-3xl md:!text-5xl">description</span>
                                                )}
                                            </button>

                                            {isAdmin ? (
                                                <>
                                                    <button
                                                        onClick={() => handleOpenModal(s)}
                                                        className="btn btn-ghost text-blue-600 hover:bg-blue-50 w-12 h-12 md:w-16 md:h-16 p-0 flex items-center justify-center rounded-2xl transition-all shadow-sm border border-blue-100"
                                                        title="Editar"
                                                    >
                                                        <span className="material-symbols-outlined !text-3xl md:!text-5xl">edit</span>
                                                    </button>
                                                    <button
                                                        onClick={() => setDeleteTarget(s)}
                                                        className="btn btn-ghost text-rose-600 hover:bg-rose-50 w-12 h-12 md:w-16 md:h-16 p-0 flex items-center justify-center rounded-2xl transition-all shadow-sm border border-rose-100"
                                                        title="Eliminar"
                                                    >
                                                        <span className="material-symbols-outlined !text-3xl md:!text-5xl">delete</span>
                                                    </button>
                                                </>
                                            ) : (
                                                <>
                                                    <div className="w-12 h-12 md:w-16 md:h-16 flex items-center justify-center opacity-20 cursor-not-allowed bg-slate-100 rounded-2xl border border-slate-200" title="Sin permisos de edición">
                                                        <span className="material-symbols-outlined !text-3xl md:!text-5xl">edit</span>
                                                    </div>
                                                    <div className="w-12 h-12 md:w-16 md:h-16 flex items-center justify-center opacity-20 cursor-not-allowed bg-slate-100 rounded-2xl border border-slate-200" title="Sin permisos para eliminar">
                                                        <span className="material-symbols-outlined !text-3xl md:!text-5xl">delete</span>
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    </td>
                                    <td className="sticky left-0 bg-white z-10 shadow-[2px_0_5px_rgba(0,0,0,0.05)]">
                                        <div className="font-bold text-slate-900">{s.nombres} {s.apellidos}</div>
                                        <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">{s.tipo_documento} {s.numero_documento}</div>
                                    </td>
                                    <td>
                                        <div className="text-sm font-medium">{s.tipo_documento} {s.numero_documento}</div>
                                        <div className="text-xs text-slate-400">{s.fecha_nac ? new Date(s.fecha_nac).toLocaleDateString() : 'Sin fecha'}</div>
                                    </td>
                                    <td>
                                        <div className="flex flex-col items-start gap-1">
                                            <span className="badge badge-primary">{s.cursos?.nombre || 'Sin asignar'}</span>
                                            {s.anio_nombre && (
                                                <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                                                    Año {s.anio_nombre}
                                                </span>
                                            )}
                                        </div>
                                    </td>
                                    <td className="text-xs">
                                        <div className="font-bold">{s.sexo === 'M' ? 'Masculino' : s.sexo === 'F' ? 'Femenino' : 'N/A'}</div>
                                        <div>RH: {s.tipo_sangre || 'S/G'}</div>
                                        <div className="text-slate-400">{s.lugar_nacimiento || 'S/L'}</div>
                                    </td>
                                    <td className="text-xs">
                                        <div className="font-medium">{s.celular || s.telefono || 'Sin tel.'}</div>
                                        <div className="text-slate-400">{s.correo || 'Sin correo'}</div>
                                        <div className="text-[10px] truncate max-w-[120px]">{s.direccion || 'Sin dir.'}</div>
                                    </td>
                                    <td className="text-xs">
                                        <div className="font-bold">{s.nombre_padre || 'Sin datos'}</div>
                                        <div className="text-slate-400">{s.telefono_padre || s.documento_padre || '-'}</div>
                                        <div className="italic text-[10px]">{s.ocupacion_padre || '-'}</div>
                                    </td>
                                    <td className="text-xs">
                                        <div className="font-bold">{s.nombre_madre || 'Sin datos'}</div>
                                        <div className="text-slate-400">{s.telefono_madre || s.documento_madre || '-'}</div>
                                        <div className="italic text-[10px]">{s.ocupacion_madre || '-'}</div>
                                    </td>

                                    <td>
                                        <span className={`badge ${s.registro_completo ? 'badge-success' : 'badge-warning'}`}>
                                            {s.registro_completo ? 'Completo' : 'Pendiente'}
                                        </span>
                                    </td>
                                    <td>
                                        <span className={`badge capitalize ${getEstadoBadgeClass(s.estado)}`}>
                                            {s.estado || 'Activo'}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                            {filteredStudents.length === 0 && (
                                <tr><td colSpan="11" className="text-center py-20 text-slate-400">No se encontraron estudiantes en el año/filtros seleccionados.</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Modal Crear / Editar Estudiante */}
            {showModal && (
                <div className="modal-backdrop">
                    <div className="modal animate-fadeInUp !max-w-6xl">
                        <div className="modal-header">
                            <h3 className="modal-title">{formData.id ? 'Editar Estudiante' : 'Pre-registrar Estudiante'}</h3>
                            <button onClick={() => setShowModal(false)} className="btn btn-ghost btn-sm">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>
                        <div className="modal-body max-h-[70vh] overflow-y-auto">
                            <form id="studentForm" onSubmit={handleSubmit} className="space-y-8">
                                {/* Datos Básicos */}
                                <section>
                                    <h4 className="text-sm font-bold text-blue-600 uppercase tracking-wider mb-4 border-b pb-1">Datos Básicos</h4>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                        <div className="form-group"><label className="form-label">Nombres</label><input type="text" required className="form-input" value={formData.nombres} onChange={e => setFormData({ ...formData, nombres: e.target.value })} /></div>
                                        <div className="form-group"><label className="form-label">Apellidos</label><input type="text" required className="form-input" value={formData.apellidos} onChange={e => setFormData({ ...formData, apellidos: e.target.value })} /></div>
                                        <div className="grid grid-cols-2 gap-2">
                                            <div className="form-group">
                                                <label className="form-label">Tipo Doc.</label>
                                                <select className="form-input" value={formData.tipo_documento} onChange={e => setFormData({ ...formData, tipo_documento: e.target.value })}>
                                                    <option value="RC">RC</option><option value="TI">TI</option>
                                                </select>
                                            </div>
                                            <div className="form-group"><label className="form-label">Número</label><input type="text" required className="form-input" value={formData.numero_documento} onChange={e => setFormData({ ...formData, numero_documento: e.target.value })} /></div>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                                        <div className="form-group"><label className="form-label">Fecha Nacimiento</label><input type="date" className="form-input" value={formData.fecha_nac} onChange={e => setFormData({ ...formData, fecha_nac: e.target.value })} /></div>
                                        <div className="form-group"><label className="form-label">Lugar Nacimiento</label><input type="text" className="form-input" value={formData.lugar_nacimiento} onChange={e => setFormData({ ...formData, lugar_nacimiento: e.target.value })} /></div>
                                        <div className="grid grid-cols-2 gap-2">
                                            <div className="form-group">
                                                <label className="form-label">Sexo</label>
                                                <select className="form-input" value={formData.sexo} onChange={e => setFormData({ ...formData, sexo: e.target.value })}>
                                                    <option value="">Seleccione</option><option value="M">Masculino</option><option value="F">Femenino</option>
                                                </select>
                                            </div>
                                            <div className="form-group">
                                                <label className="form-label">T. Sangre</label>
                                                <select className="form-input" value={formData.tipo_sangre} onChange={e => setFormData({ ...formData, tipo_sangre: e.target.value })}>
                                                    <option value="">Seleccione</option><option value="O+">O+</option><option value="O-">O-</option><option value="A+">A+</option><option value="A-">A-</option><option value="B+">B+</option><option value="B-">B-</option><option value="AB+">AB+</option><option value="AB-">AB-</option>
                                                </select>
                                            </div>
                                        </div>
                                    </div>
                                </section>

                                {/* Contacto y Salud */}
                                <section>
                                    <h4 className="text-sm font-bold text-blue-600 uppercase tracking-wider mb-4 border-b pb-1">Contacto y Otros</h4>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        <div className="form-group"><label className="form-label">Dirección</label><input type="text" className="form-input" value={formData.direccion} onChange={e => setFormData({ ...formData, direccion: e.target.value })} /></div>
                                        <div className="form-group"><label className="form-label">Correo Electrónico</label><input type="email" className="form-input" value={formData.correo} onChange={e => setFormData({ ...formData, correo: e.target.value })} /></div>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mt-4">
                                        <div className="form-group"><label className="form-label">Teléfono</label><input type="text" className="form-input" value={formData.telefono} onChange={e => setFormData({ ...formData, telefono: e.target.value })} /></div>
                                        <div className="form-group"><label className="form-label">Celular</label><input type="text" className="form-input" value={formData.celular} onChange={e => setFormData({ ...formData, celular: e.target.value })} /></div>
                                        <div className="form-group"><label className="form-label">EPS</label><input type="text" className="form-input" value={formData.eps} onChange={e => setFormData({ ...formData, eps: e.target.value })} /></div>
                                        <div className="form-group"><label className="form-label">Religión</label><input type="text" className="form-input" value={formData.religion} onChange={e => setFormData({ ...formData, religion: e.target.value })} /></div>
                                    </div>
                                </section>

                                {/* Información de los Padres */}
                                <section>
                                    <h4 className="text-sm font-bold text-blue-600 uppercase tracking-wider mb-4 border-b pb-1">Información de los Padres</h4>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <div className="space-y-4 p-4 bg-slate-50 rounded-xl">
                                            <p className="text-xs font-bold text-slate-400 uppercase">Datos del Padre</p>
                                            <div className="form-group"><label className="form-label">Nombre Completo</label><input type="text" className="form-input" value={formData.nombre_padre} onChange={e => setFormData({ ...formData, nombre_padre: e.target.value })} /></div>
                                            <div className="grid grid-cols-2 gap-2">
                                                <div className="form-group"><label className="form-label">Identificación</label><input type="text" className="form-input" value={formData.documento_padre} onChange={e => setFormData({ ...formData, documento_padre: e.target.value })} /></div>
                                                <div className="form-group"><label className="form-label">Teléfono</label><input type="text" className="form-input" value={formData.telefono_padre} onChange={e => setFormData({ ...formData, telefono_padre: e.target.value })} /></div>
                                            </div>
                                            <div className="form-group"><label className="form-label">Ocupación</label><input type="text" className="form-input" value={formData.ocupacion_padre} onChange={e => setFormData({ ...formData, ocupacion_padre: e.target.value })} /></div>
                                        </div>
                                        <div className="space-y-4 p-4 bg-slate-50 rounded-xl">
                                            <p className="text-xs font-bold text-slate-400 uppercase">Datos de la Madre</p>
                                            <div className="form-group"><label className="form-label">Nombre Completo</label><input type="text" className="form-input" value={formData.nombre_madre} onChange={e => setFormData({ ...formData, nombre_madre: e.target.value })} /></div>
                                            <div className="grid grid-cols-2 gap-2">
                                                <div className="form-group"><label className="form-label">Identificación</label><input type="text" className="form-input" value={formData.documento_madre} onChange={e => setFormData({ ...formData, documento_madre: e.target.value })} /></div>
                                                <div className="form-group"><label className="form-label">Teléfono</label><input type="text" className="form-input" value={formData.telefono_madre} onChange={e => setFormData({ ...formData, telefono_madre: e.target.value })} /></div>
                                            </div>
                                            <div className="form-group"><label className="form-label">Ocupación</label><input type="text" className="form-input" value={formData.ocupacion_madre} onChange={e => setFormData({ ...formData, ocupacion_madre: e.target.value })} /></div>
                                        </div>
                                    </div>
                                </section>

                                {/* Académico y Observaciones */}
                                <section>
                                    <h4 className="text-sm font-bold text-blue-600 uppercase tracking-wider mb-4 border-b pb-1">Matrícula Académica y Observaciones</h4>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                        <div className="form-group">
                                            <label className="form-label">Año Académico</label>
                                            <select required className="form-input" value={formData.anio_academico_id} onChange={e => setFormData({ ...formData, anio_academico_id: e.target.value, matricula_id: null })}>
                                                <option value="">Seleccionar Año</option>
                                                {(formData.id ? years : years.filter(y => y.estado || y.id === formData.anio_academico_id)).map(y => (
                                                    <option key={y.id} value={y.id}>{y.anio} {y.estado ? '(Activo)' : ''}</option>
                                                ))}
                                            </select>
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label">Curso en este Año</label>
                                            <select required className="form-input" value={formData.curso_id} onChange={e => setFormData({ ...formData, curso_id: e.target.value })}>
                                                <option value="">Seleccionar Curso</option>
                                                {courses.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                                            </select>
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label">Estado de Matrícula</label>
                                            <select required className="form-input" value={formData.estado} onChange={e => setFormData({ ...formData, estado: e.target.value })}>
                                                <option value="activo">Activo</option>
                                                <option value="promovido">Promovido</option>
                                                <option value="graduado">Graduado</option>
                                                <option value="retirado">Retirado</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                                        <div className="form-group"><label className="form-label">Debilidades</label><textarea className="form-input h-20" value={formData.debilidades} onChange={e => setFormData({ ...formData, debilidades: e.target.value })} placeholder="Aspectos a mejorar..."></textarea></div>
                                        <div className="form-group"><label className="form-label">Fortalezas</label><textarea className="form-input h-20" value={formData.fortalezas} onChange={e => setFormData({ ...formData, fortalezas: e.target.value })} placeholder="Habilidades y capacidades..."></textarea></div>
                                    </div>
                                </section>
                            </form>
                        </div>
                        <div className="modal-footer">
                            <button type="button" onClick={() => setShowModal(false)} className="btn btn-ghost">Cancelar</button>
                            <button type="submit" form="studentForm" className="btn btn-primary" disabled={loading}>{loading ? 'Guardando...' : 'Guardar Estudiante'}</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Confirmación de Eliminación (Visual en DOM) */}
            {deleteTarget && (
                <div className="modal-backdrop">
                    <div className="modal !max-w-lg animate-fadeInUp">
                        <div className="modal-header">
                            <h3 className="modal-title text-rose-600 flex items-center gap-2">
                                <span className="material-symbols-outlined">warning</span>
                                Eliminar Registro
                            </h3>
                            <button onClick={() => setDeleteTarget(null)} className="btn btn-ghost btn-sm">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>
                        <div className="modal-body space-y-4">
                            <p className="text-slate-700 font-medium">
                                ¿Qué deseas hacer con <strong>{deleteTarget.nombres} {deleteTarget.apellidos}</strong>?
                            </p>
                            {deleteTarget.matricula_id && matriculas.filter(m => m.estudiante_id === deleteTarget.id).length > 1 && (
                                <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
                                    Este estudiante tiene historial en varios años académicos. Puedes quitar únicamente su matrícula del año <strong>{deleteTarget.anio_nombre}</strong> conservando el resto de su historial, o eliminar su ficha completa.
                                </div>
                            )}
                        </div>
                        <div className="modal-footer flex flex-wrap justify-end gap-2">
                            <button type="button" onClick={() => setDeleteTarget(null)} className="btn btn-ghost">Cancelar</button>
                            {deleteTarget.matricula_id && matriculas.filter(m => m.estudiante_id === deleteTarget.id).length > 1 && (
                                <button
                                    type="button"
                                    onClick={() => handleConfirmDelete('matricula')}
                                    className="btn bg-amber-500 hover:bg-amber-600 text-white"
                                    disabled={loading}
                                >
                                    Quitar solo de {deleteTarget.anio_nombre}
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => handleConfirmDelete('all')}
                                className="btn bg-rose-600 hover:bg-rose-700 text-white"
                                disabled={loading}
                            >
                                Eliminar Estudiante Completo
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Prematrícula Masiva */}
            {showPromoModal && (
                <div className="modal-backdrop z-[100]">
                    <div className="modal animate-fadeInUp !max-w-7xl max-h-[92vh] flex flex-col">
                        <div className="modal-header bg-slate-50 shrink-0">
                            <div>
                                <h3 className="modal-title flex items-center gap-2 text-indigo-700">
                                    <span className="material-symbols-outlined">move_up</span>
                                    Prematrícula Masiva y Promoción de Grado
                                </h3>
                                <p className="text-xs text-slate-500 font-medium mt-1">
                                    Promueve los estudiantes de un año lectivo al siguiente conservando intacto su historial académico y de pagos del año anterior.
                                </p>
                            </div>
                            <button onClick={() => setShowPromoModal(false)} className="btn btn-ghost btn-sm">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>

                        <div className="modal-body overflow-y-auto space-y-5 flex-1">
                            {/* Selectores de Año Origen / Destino y Filtros */}
                            <div className="grid grid-cols-1 md:grid-cols-5 gap-4 p-4 bg-indigo-50/60 border border-indigo-100 rounded-2xl">
                                <div className="form-group">
                                    <label className="form-label text-xs font-black uppercase text-indigo-700">Año Origen</label>
                                    <select
                                        className="form-input bg-white font-bold"
                                        value={promoSourceYearId}
                                        onChange={e => setPromoSourceYearId(e.target.value)}
                                    >
                                        <option value="">Seleccionar...</option>
                                        {years.map(y => (
                                            <option key={y.id} value={y.id}>{y.anio} {y.estado ? '(Activo)' : ''}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label className="form-label text-xs font-black uppercase text-emerald-700">Año Destino</label>
                                    <select
                                        className="form-input bg-white font-bold"
                                        value={promoTargetYearId}
                                        onChange={e => setPromoTargetYearId(e.target.value)}
                                    >
                                        <option value="">Seleccionar...</option>
                                        {years.map(y => (
                                            <option key={y.id} value={y.id}>{y.anio} {y.estado ? '(Activo)' : ''}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label className="form-label text-xs font-bold uppercase text-slate-600">Filtrar Grado Origen</label>
                                    <select
                                        className="form-input bg-white"
                                        value={promoCourseFilter}
                                        onChange={e => setPromoCourseFilter(e.target.value)}
                                    >
                                        <option value="">Todos los grados</option>
                                        {courses.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label className="form-label text-xs font-bold uppercase text-slate-600">Estado / Cupo</label>
                                    <select
                                        className="form-input bg-white"
                                        value={promoCupoFilter}
                                        onChange={e => setPromoCupoFilter(e.target.value)}
                                    >
                                        <option value="">Todos</option>
                                        <option value="pendientes_destino">Sin matricular en destino</option>
                                        <option value="confirmado">Cupo confirmado</option>
                                        <option value="sin_responder">Sin responder cupo</option>
                                        <option value="no confirmado">No continuará</option>
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label className="form-label text-xs font-bold uppercase text-slate-600">Buscar Alumno</label>
                                    <input
                                        type="text"
                                        className="form-input bg-white"
                                        placeholder="Nombre o documento..."
                                        value={promoQuery}
                                        onChange={e => setPromoQuery(e.target.value)}
                                    />
                                </div>
                            </div>

                            {promoSourceYearId && promoTargetYearId && promoSourceYearId === promoTargetYearId && (
                                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-sm font-bold flex items-center gap-2">
                                    <span className="material-symbols-outlined text-lg">error</span>
                                    El Año Origen y el Año Destino deben ser distintos para promover estudiantes.
                                </div>
                            )}

                            {/* Tabla de selección */}
                            <div className="border border-slate-200 rounded-2xl overflow-hidden">
                                <div className="overflow-x-auto max-h-[48vh]">
                                    <table className="data-table">
                                        <thead className="sticky top-0 bg-slate-100 z-10">
                                            <tr>
                                                <th className="w-12 text-center">
                                                    <input
                                                        type="checkbox"
                                                        className="w-5 h-5 rounded border-slate-300 text-indigo-600 cursor-pointer"
                                                        checked={allFilteredSelected}
                                                        onChange={e => handleToggleAllPromo(e.target.checked)}
                                                        title="Seleccionar / deseleccionar visibles"
                                                    />
                                                </th>
                                                <th>Estudiante</th>
                                                <th>Grado Origen</th>
                                                <th>Confirmación Cupo</th>
                                                <th>Estado en Destino</th>
                                                <th>Grado Destino / Acción</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredPromoCandidates.length === 0 ? (
                                                <tr>
                                                    <td colSpan="6" className="text-center py-12 text-slate-400 font-medium">
                                                        No se encontraron estudiantes en el año origen con esos filtros.
                                                    </td>
                                                </tr>
                                            ) : filteredPromoCandidates.map(c => {
                                                const isChecked = Boolean(promoSelected[c.id]);
                                                return (
                                                    <tr key={c.id} className={isChecked ? 'bg-indigo-50/40' : ''}>
                                                        <td className="text-center">
                                                            <input
                                                                type="checkbox"
                                                                className="w-5 h-5 rounded border-slate-300 text-indigo-600 cursor-pointer"
                                                                checked={isChecked}
                                                                onChange={e => setPromoSelected(prev => ({ ...prev, [c.id]: e.target.checked }))}
                                                            />
                                                        </td>
                                                        <td>
                                                            <div className="font-bold text-slate-800">{c.apellidos} {c.nombres}</div>
                                                            <div className="text-xs text-slate-500">{c.tipo_documento} {c.numero_documento}</div>
                                                        </td>
                                                        <td>
                                                            <span className="badge badge-primary">{c.source_curso_nombre}</span>
                                                        </td>
                                                        <td>
                                                            {c.cupo_estado === 'confirmado' ? (
                                                                <span className="badge badge-success">Confirmado</span>
                                                            ) : c.cupo_estado === 'no confirmado' ? (
                                                                <span className="badge badge-error">No continuará</span>
                                                            ) : (
                                                                <span className="badge bg-slate-100 text-slate-600">Sin responder</span>
                                                            )}
                                                        </td>
                                                        <td>
                                                            {c.already_in_target ? (
                                                                <span className="badge badge-success">
                                                                    Ya en destino ({c.target_existing_course_nombre})
                                                                </span>
                                                            ) : (
                                                                <span className="badge badge-warning">Pendiente</span>
                                                            )}
                                                        </td>
                                                        <td className="min-w-[230px]">
                                                            <select
                                                                className="form-input py-1.5 text-sm font-semibold"
                                                                value={promoTargetCourses[c.id] || ''}
                                                                onChange={e => setPromoTargetCourses(prev => ({ ...prev, [c.id]: e.target.value }))}
                                                            >
                                                                <option value="">Seleccionar destino...</option>
                                                                {courses.map(course => (
                                                                    <option key={course.id} value={course.id}>
                                                                        Pasar a: {course.nombre}
                                                                    </option>
                                                                ))}
                                                                <option value="GRADUAR">Graduar (Finalizó Transición)</option>
                                                            </select>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>

                        <div className="modal-footer bg-slate-50 shrink-0 flex flex-col sm:flex-row items-center justify-between gap-4">
                            <div className="text-sm font-bold text-slate-600">
                                Seleccionados para procesar: <span className="text-indigo-700 text-lg">{selectedPromoCount}</span> de {promoCandidates.length}
                            </div>
                            <div className="flex gap-3">
                                <button type="button" onClick={() => setShowPromoModal(false)} className="btn btn-ghost" disabled={processingPromo}>
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    onClick={handleProcessPreMatricula}
                                    disabled={processingPromo || selectedPromoCount === 0 || !promoSourceYearId || !promoTargetYearId || promoSourceYearId === promoTargetYearId}
                                    className="btn bg-indigo-600 hover:bg-indigo-700 text-white px-8 flex items-center gap-2 shadow-lg shadow-indigo-200"
                                >
                                    <span className={`material-symbols-outlined ${processingPromo ? 'animate-spin' : ''}`}>
                                        {processingPromo ? 'sync' : 'how_to_reg'}
                                    </span>
                                    {processingPromo ? 'Procesando...' : `Confirmar Prematrícula (${selectedPromoCount})`}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
