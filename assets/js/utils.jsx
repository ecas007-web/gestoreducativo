import { supabase } from './config.jsx';

/**
 * Muestra un toast de notificación en el DOM
 */
export function mostrarToast(mensaje, tipo = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.style.cssText = 'position:fixed;top:1.5rem;right:1.5rem;z-index:9999;display:flex;flex-direction:column;gap:0.75rem;';
        document.body.appendChild(container);
    }

    const colores = {
        success: 'bg-emerald-50 border-emerald-400 text-emerald-800',
        error: 'bg-red-50 border-red-400 text-red-800',
        info: 'bg-blue-50 border-blue-400 text-blue-800',
        warning: 'bg-amber-50 border-amber-400 text-amber-800',
    };
    const iconos = {
        success: 'check_circle',
        error: 'error',
        info: 'info',
        warning: 'warning',
    };

    const toast = document.createElement('div');
    toast.className = `flex items-center gap-4 px-6 py-5 rounded-2xl border-2 shadow-2xl text-lg font-bold transition-all duration-500 ${colores[tipo]}`;
    toast.style.cssText = 'min-width:340px;max-width:500px;opacity:0;transform:translateY(-20px) scale(0.95);';
    toast.innerHTML = `
    <span class="material-symbols-outlined text-3xl shrink-0">${iconos[tipo]}</span>
    <span class="flex-1 leading-tight">${mensaje}</span>
    <button class="ml-4 p-1 rounded-full hover:bg-black/5 transition-colors close-toast shrink-0">
      <span class="material-symbols-outlined text-xl">close</span>
    </button>`;

    container.appendChild(toast);

    // Event listener for close button
    toast.querySelector('.close-toast').addEventListener('click', () => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-20px) scale(0.95)';
        setTimeout(() => toast.remove(), 500);
    });

    requestAnimationFrame(() => {
        setTimeout(() => {
            toast.style.opacity = '1';
            toast.style.transform = 'translateY(0) scale(1)';
        }, 10);
    });
    setTimeout(() => {
        if (toast.parentElement) {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(-20px) scale(0.95)';
            setTimeout(() => toast.remove(), 500);
        }
    }, 6000);
}

/**
 * Formatea un número como moneda colombiana
 */
export function formatearMoneda(valor) {
    return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(valor);
}

/**
 * Obtiene el nombre del mes en español
 */
export function nombreMes(num) {
    const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    return meses[num - 1] || '';
}

/**
 * Obtiene el perfil del usuario actual (legacy, prefer usedAuth hook)
 */
export async function obtenerPerfil() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data } = await supabase.from('profiles').select('*').eq('id', user.id).single();
    return data;
}

/**
 * Normaliza el nombre de un curso sin tildes y en minúsculas
 */
export function normalizarTexto(texto = '') {
    return String(texto)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

/**
 * Dado el nombre del curso actual y la lista de cursos disponibles,
 * retorna el curso siguiente sugerido o indica si se gradúa (Transición).
 * Orden institucional: Párvulo -> Prejardín -> Jardín -> Transición -> Graduado
 */
export function resolverSiguienteCurso(nombreCursoActual, listaCursos = []) {
    const clean = normalizarTexto(nombreCursoActual);
    if (!clean) return { nextCourse: null, isGraduating: false };

    const findCourse = (predicate) => listaCursos.find(c => predicate(normalizarTexto(c.nombre))) || null;

    if (clean.includes('parvulo')) {
        const next = findCourse(n => n.includes('prejardin') || n.includes('pre jardin'));
        return { nextCourse: next, isGraduating: false };
    }
    if (clean.includes('prejardin') || clean.includes('pre jardin')) {
        const next = findCourse(n => n.includes('jardin') && !n.includes('pre'));
        return { nextCourse: next, isGraduating: false };
    }
    if (clean.includes('jardin')) {
        const next = findCourse(n => n.includes('transicion'));
        return { nextCourse: next, isGraduating: false };
    }
    if (clean.includes('transicion')) {
        return { nextCourse: null, isGraduating: true };
    }

    return { nextCourse: null, isGraduating: false };
}

/**
 * Consulta los estudiantes matriculados en un año académico específico (y curso opcional)
 * usando estudiante_matriculas como fuente de verdad, con respaldo sobre estudiantes.
 * @param {string} anioId - UUID del año académico
 * @param {object} options
 * @param {string} [options.cursoId] - Filtrar por curso específico
 * @param {boolean} [options.soloActivos=false] - Si es true, solo incluye matrículas en estado 'activo' (para listas de clase vigentes). Si es false, incluye 'activo', 'promovido' y 'graduado' (excluyendo 'retirado'), ideal para pagos y reportes históricos.
 */
export async function consultarEstudiantesMatriculados(anioId, { cursoId = null, soloActivos = false } = {}) {
    if (!anioId) return [];

    let matQuery = supabase
        .from('estudiante_matriculas')
        .select('id, estudiante_id, anio_academico_id, curso_id, estado, cursos(id, nombre, descripcion), estudiantes(*)')
        .eq('anio_academico_id', anioId);

    if (cursoId) {
        matQuery = matQuery.eq('curso_id', cursoId);
    }

    if (soloActivos) {
        matQuery = matQuery.eq('estado', 'activo');
    } else {
        matQuery = matQuery.neq('estado', 'retirado');
    }

    const { data: matriculas, error: matErr } = await matQuery;
    if (matErr) throw matErr;

    const mappedFromMatriculas = (matriculas || [])
        .filter(m => m.estudiantes)
        .map(m => ({
            ...m.estudiantes,
            matricula_id: m.id,
            curso_id: m.curso_id,
            cursos: m.cursos,
            curso: m.cursos,
            anio_academico_id: m.anio_academico_id,
            estado_matricula: m.estado,
            estado: m.estado
        }));

    // Respaldo por si existen estudiantes en la tabla base con ese año aún sin fila en estudiante_matriculas
    let fallbackQuery = supabase
        .from('estudiantes')
        .select('*, cursos(id, nombre, descripcion)')
        .eq('anio_academico_id', anioId);

    if (cursoId) {
        fallbackQuery = fallbackQuery.eq('curso_id', cursoId);
    }
    if (soloActivos) {
        fallbackQuery = fallbackQuery.eq('estado', 'activo');
    } else {
        fallbackQuery = fallbackQuery.neq('estado', 'retirado');
    }

    const { data: fallbackEst } = await fallbackQuery;
    const idsEnMatricula = new Set(mappedFromMatriculas.map(e => e.id));

    // Verificar que los estudiantes de respaldo no tengan ya matrículas gestionadas en estudiante_matriculas
    let idsConMatricula = idsEnMatricula;
    const candidatosFallback = (fallbackEst || []).filter(e => !idsEnMatricula.has(e.id));
    if (candidatosFallback.length > 0) {
        const { data: todasMat } = await supabase
            .from('estudiante_matriculas')
            .select('estudiante_id')
            .in('estudiante_id', candidatosFallback.map(e => e.id));
        idsConMatricula = new Set([
            ...idsEnMatricula,
            ...(todasMat || []).map(m => m.estudiante_id)
        ]);
    }

    const extras = (fallbackEst || [])
        .filter(e => !idsConMatricula.has(e.id))
        .map(e => ({
            ...e,
            curso: e.cursos,
            estado_matricula: e.estado || 'activo'
        }));

    return [...mappedFromMatriculas, ...extras].sort((a, b) =>
        (a.apellidos || '').localeCompare(b.apellidos || '')
    );
}
