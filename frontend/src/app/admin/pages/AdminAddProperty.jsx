import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  ChevronLeft, Loader2, Save, Layers, ArrowRight, 
  MapPin, Check, Plus, Trash2, Info 
} from 'lucide-react';
import adminService from '../../../services/adminService';
import { api, hotelService } from '../../../services/apiService';
import toast from 'react-hot-toast';
import LocationSelector from '../../../components/ui/LocationSelector';

const unitFieldMapping = {
  carpetArea: 'carpetAreaUnit',
  builtUpArea: 'builtUpAreaUnit',
  superArea: 'superAreaUnit',
  plotArea: 'areaUnit',
  entranceWidth: 'entranceWidthUnit',
  ceilingHeight: 'ceilingHeightUnit'
};

const pricingFieldsToFilter = [
  'priceNegotiable',
  'taxExcluded',
  'electricityWaterExcluded',
  'maintenanceCharges',
  'maintenanceFrequency',
  'bookingAmount'
];

const AdminAddProperty = () => {
  const location = useLocation();
  const basePath = location.pathname.startsWith('/manager') ? '/manager' : '/admin';
  const navigate = useNavigate();
  const existingProperty = location.state?.existingProperty || location.state?.existingProject;
  const isEditing = !!existingProperty;

  const [loading, setLoading] = useState(false);
  const [configs, setConfigs] = useState([]);
  
  // Selection states
  const [selectedTxn, setSelectedTxn] = useState(() => 
    existingProperty?.transactionType || 
    existingProperty?.dynamicData?.transactionType || 
    existingProperty?.listingType ||
    sessionStorage.getItem('adminPropTxn') || ''
  );
  const [selectedCat, setSelectedCat] = useState(() => 
    existingProperty?.propertyCategory || 
    existingProperty?.dynamicCategory?.name || 
    existingProperty?.dynamicCategory?.displayName || 
    existingProperty?.dynamicData?.propertyCategory || 
    existingProperty?.dynamicData?.category ||
    sessionStorage.getItem('adminPropCat') || ''
  );
  const [selectedPropType, setSelectedPropType] = useState(() => 
    existingProperty?.propertyType || 
    existingProperty?.dynamicData?.propertyType || 
    sessionStorage.getItem('adminPropType') || ''
  );
  
  const [creators, setCreators] = useState([]);
  const [selectedCreator, setSelectedCreator] = useState(() => 
    existingProperty?.userId?._id || 
    existingProperty?.userId || 
    existingProperty?.partnerId?._id || 
    existingProperty?.partnerId || 
    sessionStorage.getItem('adminPropCreator') || ''
  );
  const [creatorSearch, setCreatorSearch] = useState('');
  
  const [template, setTemplate] = useState(null);
  const [currentStepIndex, setCurrentStepIndex] = useState(() => {
    if (isEditing) return 0;
    const saved = sessionStorage.getItem('adminPropStep');
    return saved ? parseInt(saved) : 0;
  });
  const [errors, setErrors] = useState({});
  const [formData, setFormData] = useState(() => {
    if (isEditing) {
      const initialForm = {
        ...(existingProperty.dynamicData || {}),
        ...(existingProperty.address || {}),
        propertyName: existingProperty.propertyName || existingProperty.dynamicData?.propertyName || '',
        description: existingProperty.description || existingProperty.dynamicData?.description || '',
        propertyImages: existingProperty.propertyImages || existingProperty.images || existingProperty.photos || [],
        photos: existingProperty.photos || existingProperty.images || existingProperty.propertyImages || [],
        coverImage: existingProperty.coverImage || ''
      };
      if (existingProperty.builderProjectDetails) {
        initialForm.bpd_possessionStatus = existingProperty.builderProjectDetails.possessionStatus || '';
        initialForm.bpd_possessionYear = existingProperty.builderProjectDetails.possessionYear || '';
        if (existingProperty.builderProjectDetails.ratings) {
          initialForm.bpd_constructionQuality = existingProperty.builderProjectDetails.ratings.constructionQuality || '';
          initialForm.bpd_aiSummary = existingProperty.builderProjectDetails.ratings.aiSummary || '';
        }
        if (existingProperty.builderProjectDetails.priceHistory) {
          initialForm.bpd_currentPricePerSqft = existingProperty.builderProjectDetails.priceHistory.currentPricePerSqft || '';
          initialForm.bpd_appreciationLast3Years = existingProperty.builderProjectDetails.priceHistory.appreciationLast3Years || '';
        }
      }
      if (!initialForm.expectedPrice && (existingProperty.buyDetails?.expectedPrice || existingProperty.plotDetails?.expectedPrice || existingProperty.startingPrice || existingProperty.price)) {
        initialForm.expectedPrice = existingProperty.buyDetails?.expectedPrice || existingProperty.plotDetails?.expectedPrice || existingProperty.startingPrice || existingProperty.price;
      }
      if (!initialForm.monthlyRent && (existingProperty.rentDetails?.monthlyRent || existingProperty.pgDetails?.monthlyRent)) {
        initialForm.monthlyRent = existingProperty.rentDetails?.monthlyRent || existingProperty.pgDetails?.monthlyRent;
      }
      if (!initialForm.carpetArea && existingProperty.carpetArea) {
        initialForm.carpetArea = existingProperty.carpetArea;
      }
      if (!initialForm.superArea && existingProperty.superArea) {
        initialForm.superArea = existingProperty.superArea;
      }
      if (!initialForm.plotArea && (existingProperty.plotDetails?.plotArea || existingProperty.plotArea)) {
        initialForm.plotArea = existingProperty.plotDetails?.plotArea || existingProperty.plotArea;
      }
      return initialForm;
    }
    const saved = sessionStorage.getItem('adminPropDraft');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (!parsed.country) parsed.country = 'India';
      return parsed;
    }
    return {
      country: 'India', state: '', district: '', city: '', locality: '', houseNumber: '', pincode: ''
    };
  });

  const [showPricingModal, setShowPricingModal] = useState(false);
  const [modalMaintenance, setModalMaintenance] = useState('');
  const [modalFrequency, setModalFrequency] = useState('Monthly');
  const [modalBooking, setModalBooking] = useState('');

  const [isBuilderProject, setIsBuilderProject] = useState(() => {
    const hasDetails = existingProperty?.builderProjectDetails && Object.keys(existingProperty.builderProjectDetails).length > 0;
    const isProjFlag = existingProperty?.isProject === true || existingProperty?.listingType === 'project';
    return !!(location.pathname.includes('/projects/add') || isProjFlag || existingProperty?.builderProject || hasDetails || sessionStorage.getItem('adminPropIsBuilder') === 'true');
  });

  useEffect(() => {
    if (!isEditing) {
      sessionStorage.setItem('adminPropDraft', JSON.stringify(formData));
    }
  }, [formData, isEditing]);

  useEffect(() => {
    if (!isEditing) {
      sessionStorage.setItem('adminPropTxn', selectedTxn);
      sessionStorage.setItem('adminPropCat', selectedCat);
      sessionStorage.setItem('adminPropType', selectedPropType);
      sessionStorage.setItem('adminPropCreator', selectedCreator);
      sessionStorage.setItem('adminPropStep', currentStepIndex.toString());
      sessionStorage.setItem('adminPropIsBuilder', isBuilderProject.toString());
    }
  }, [selectedTxn, selectedCat, selectedPropType, selectedCreator, currentStepIndex, isBuilderProject, isEditing]);

  // Restore template if we are past step 0 on mount
  useEffect(() => {
    const fetchTemplate = async () => {
      if (currentStepIndex > 0 && !template && selectedTxn && selectedCat && selectedPropType) {
        try {
          const endpoint = isBuilderProject ? '/builder-forms' : '/admin/property-forms';
          const res = await api.get(endpoint, {
            params: { transactionType: selectedTxn, category: selectedCat, propertyType: selectedPropType }
          });
          if (res.data.success && res.data.data.length > 0) {
            setTemplate(res.data.data[0]);
          } else {
            setCurrentStepIndex(0);
          }
        } catch (err) {
          setCurrentStepIndex(0);
        }
      }
    };
    fetchTemplate();
  }, [currentStepIndex, template, selectedTxn, selectedCat, selectedPropType, isBuilderProject]);

  // Fetch Category combinations and Builders on load
  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const configsEndpoint = isBuilderProject ? '/builder-forms/configs' : '/property-forms/configs';
        let creatorsPromise;
        if (isBuilderProject) {
          creatorsPromise = adminService.getBuilders({ limit: 1000 });
        } else {
          creatorsPromise = adminService.getUsers({ role: 'owner,broker', limit: 1000 });
        }

        const [configsRes, creatorsRes] = await Promise.all([
          api.get(configsEndpoint),
          creatorsPromise
        ]);
        
        if (configsRes.data.success) {
          setConfigs(configsRes.data.configs);
          if (!isEditing) {
            // Only clear if nothing was loaded from session storage
            if (!sessionStorage.getItem('adminPropTxn')) {
              setSelectedTxn('');
              setSelectedCat('');
              setSelectedPropType('');
            }
          }
        }
        if (creatorsRes.success) {
          const fetchedCreators = isBuilderProject 
            ? (creatorsRes.builders || []).filter(b => b.builderProfile?.approvalStatus === 'approved') 
            : (creatorsRes.users || []);
          setCreators(fetchedCreators);
          const initialCreatorId = existingProperty?.userId?._id || existingProperty?.userId || sessionStorage.getItem('adminPropCreator');
          if (initialCreatorId) {
             const found = fetchedCreators.find(c => c._id === initialCreatorId);
             if (found) setCreatorSearch(isBuilderProject ? (found.builderProfile?.companyName || found.name) : found.name);
          }
        }
      } catch (err) {
        toast.error('Failed to load initial data');
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [isBuilderProject]);

  // Fetch Template when all 3 selections are made
  useEffect(() => {
    if (!selectedTxn || !selectedCat || !selectedPropType) {
      setTemplate(null);
      return;
    }

    const fetchTemplate = async () => {
      try {
        setLoading(true);
        const endpoint = isBuilderProject ? `/builder-forms/template` : `/property-forms/template`;
        const res = await api.get(endpoint, {
          params: { transactionType: selectedTxn, category: selectedCat, propertyType: selectedPropType }
        });
        if (res.data.success) {
          const sortedSteps = res.data.template.steps.sort((a, b) => a.stepNumber - b.stepNumber);
          setTemplate({ ...res.data.template, steps: sortedSteps });
          setErrors({});
        }
      } catch (err) {
        toast.error('Failed to load fields schema for selected combination.');
        setTemplate(null);
      } finally {
        setLoading(false);
      }
    };
    fetchTemplate();
  }, [selectedTxn, selectedCat, selectedPropType, isBuilderProject]);

  // Handle inputs
  const handleChange = (name, value) => {
    setFormData(prev => {
      const next = { ...prev, [name]: value };
      const unitFieldKey = unitFieldMapping[name];
      if (unitFieldKey && !next[unitFieldKey]) {
        const currentStep = template.steps[currentStepIndex];
        const matchingUnitField = currentStep?.fields?.find(f => f.name === unitFieldKey);
        if (matchingUnitField?.options?.[0]) {
          next[unitFieldKey] = matchingUnitField.options[0];
        }
      }
      return next;
    });

    if (errors[name]) {
      setErrors(prev => {
        const updated = { ...prev };
        delete updated[name];
        return updated;
      });
    }
  };

  // Extract dropdowns list
  const getCategories = () => {
    const found = configs.find(c => c.transactionType === selectedTxn);
    return found ? found.categories : [];
  };

  const getPropTypes = () => {
    const cats = getCategories();
    const found = cats.find(c => c.category === selectedCat);
    return found ? found.propertyTypes : [];
  };

  const handleTypeChange = (isBuilder) => {
    if (isEditing || currentStepIndex > 0) return;
    setIsBuilderProject(isBuilder);
    setSelectedTxn('');
    setSelectedCat('');
    setSelectedPropType('');
    setSelectedCreator('');
    setCreatorSearch('');
    setFormData({});
    setErrors({});
    setCurrentStepIndex(0);
    setTemplate(null);
  };

  const handleResetSelection = () => {
    if (isEditing) return;
    setSelectedTxn('');
    setSelectedCat('');
    setSelectedPropType('');
    setSelectedCreator('');
    setCreatorSearch('');
    setFormData({});
    setErrors({});
    setCurrentStepIndex(0);
    setTemplate(null);
    sessionStorage.removeItem('adminPropTxn');
    sessionStorage.removeItem('adminPropCat');
    sessionStorage.removeItem('adminPropType');
    sessionStorage.removeItem('adminPropCreator');
    sessionStorage.removeItem('adminPropStep');
    sessionStorage.removeItem('adminPropDraft');
  };

  // Step Validation
  const validateStep = () => {
    if (currentStepIndex === 0 && !selectedCreator) {
      toast.error(`You must select an existing ${isBuilderProject ? 'Builder' : 'Owner/Broker'} to proceed.`);
      return false;
    }

    const currentStep = template.steps[currentStepIndex];
    let newErrors = {};
    let firstErrorField = null;

    // Validate location if it's the location step
    const isLocationStep = currentStep?.title?.toLowerCase().includes('location');
    if (isLocationStep) {
      if (!formData.country) newErrors['country'] = 'Country is required';
      if (!formData.state) newErrors['state'] = 'State is required';
      if (!formData.district) newErrors['district'] = 'District is required';
      if (!formData.city) newErrors['city'] = 'City is required';
      if (formData.pincode && !/^\d{6}$/.test(formData.pincode)) {
        newErrors['pincode'] = 'Pincode must be exactly 6 digits';
        if (!firstErrorField) firstErrorField = 'pincode';
      }
    }

    currentStep.fields.forEach(field => {
      const isUnitField = ['carpetAreaUnit', 'builtUpAreaUnit', 'superAreaUnit', 'areaUnit', 'entranceWidthUnit', 'ceilingHeightUnit'].includes(field.name);
      const isCustomPricingField = pricingFieldsToFilter.includes(field.name);
      const isLocationField = isLocationStep && ['city', 'state', 'district', 'country', 'locality', 'fulladdress', 'housenumber', 'pincode'].includes(field.name.toLowerCase());
      if (isUnitField || isCustomPricingField || isLocationField) return;

      let isVisible = true;
      if (field.dependsOn?.field) {
        isVisible = formData[field.dependsOn.field] === field.dependsOn.value;
      }

      if (isVisible) {
        const value = formData[field.name];
        const isValEmpty = value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

        if (field.required && isValEmpty) {
          newErrors[field.name] = `${field.label} is required`;
          if (!firstErrorField) firstErrorField = field.name;
        } else if (!isValEmpty) {
          // Custom validations
          const isPhoneField = ['contactNumber', 'phone', 'mobile', 'mobileNumber', 'phoneNumber'].includes(field.name);
          if (isPhoneField) {
            if (!/^[6-9]\d{9}$/.test(value)) {
              newErrors[field.name] = 'Mobile number must be exactly 10 digits starting with 6-9';
              if (!firstErrorField) firstErrorField = field.name;
            }
          } else if (field.name === 'bpd_constructionQuality' || field.name === 'constructionQuality') {
            const numVal = Number(value);
            if (isNaN(numVal) || numVal < 1 || numVal > 5) {
              newErrors[field.name] = 'Construction quality rating must be a number between 1 and 5';
              if (!firstErrorField) firstErrorField = field.name;
            }
          } else if (field.name === 'bpd_possessionYear' || field.name === 'possessionYear') {
            const yearStr = String(value).trim();
            if (!/^\d{4}$/.test(yearStr)) {
              newErrors[field.name] = 'Possession year must be a 4-digit number (e.g. 2026)';
              if (!firstErrorField) firstErrorField = field.name;
            }
          } else if (field.type === 'number' && Number(value) < 0) {
            // Negative value check for number fields
            newErrors[field.name] = `${field.label} cannot be negative`;
            if (!firstErrorField) firstErrorField = field.name;
          } else if (field.validation) {
            const { min, max, minLength, maxLength, customErrorMessage } = field.validation;
            
            if (field.type === 'number') {
              const numVal = Number(value);
              if (min !== undefined && min !== null && numVal < min) {
                newErrors[field.name] = customErrorMessage || `${field.label} must be at least ${min}`;
                if (!firstErrorField) firstErrorField = field.name;
              }
              if (max !== undefined && max !== null && numVal > max) {
                newErrors[field.name] = customErrorMessage || `${field.label} must be at most ${max}`;
                if (!firstErrorField) firstErrorField = field.name;
              }
            } else if (typeof value === 'string') {
              if (minLength !== undefined && minLength !== null && value.length < minLength) {
                newErrors[field.name] = customErrorMessage || `${field.label} must be at least ${minLength} characters`;
                if (!firstErrorField) firstErrorField = field.name;
              }
              if (maxLength !== undefined && maxLength !== null && value.length > maxLength) {
                newErrors[field.name] = customErrorMessage || `${field.label} must be at most ${maxLength} characters`;
                if (!firstErrorField) firstErrorField = field.name;
              }
            }
          }
        }

        // Check repeater subfields and URL fields
        if (field.type === 'repeater' && Array.isArray(value)) {
          value.forEach((item, index) => {
            if (field.subFields) {
              field.subFields.forEach(subF => {
                if (subF.type === 'repeater') return; // Skip nested repeaters
                let isSubVisible = true;
                if (subF.dependsOn?.field) {
                  isSubVisible = item[subF.dependsOn.field] === subF.dependsOn.value;
                }
                if (isSubVisible && subF.required) {
                  const subVal = item[subF.name];
                  const isSubEmpty = subVal === undefined || subVal === null || subVal === '';
                  if (isSubEmpty) {
                    newErrors[`${field.name}_${index}_${subF.name}`] = `${subF.label} is required`;
                    if (!firstErrorField) firstErrorField = field.name;
                  }
                }
              });
            }

            ['planImageOrUrl', 'floorPlanImage'].forEach(key => {
               if (item[key] && !item[key].startsWith('http')) {
                  newErrors[`${field.name}_${index}_${key}`] = 'Please provide a valid image URL (must start with http or https) or upload an image.';
                  if (!firstErrorField) firstErrorField = field.name;
               }
            });
          });
        }
      }
    });

    // Special custom comparison validations (Area size checks)
    const carpetAreaNum = formData['carpetArea'] ? Number(formData['carpetArea']) : 0;
    const superAreaNum = formData['superArea'] ? Number(formData['superArea']) : 0;
    const builtUpAreaNum = formData['builtUpArea'] ? Number(formData['builtUpArea']) : 0;

    if (carpetAreaNum > 0) {
      if (superAreaNum > 0 && carpetAreaNum >= superAreaNum) {
        newErrors['carpetArea'] = 'Carpet Area should be less than Super Built-up Area';
        if (!firstErrorField) firstErrorField = 'carpetArea';
      }
      if (builtUpAreaNum > 0 && carpetAreaNum >= builtUpAreaNum) {
        newErrors['carpetArea'] = 'Carpet Area should be less than Built-up Area';
        if (!firstErrorField) firstErrorField = 'carpetArea';
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      if (firstErrorField) {
        const errorElement = document.getElementById(`field-${firstErrorField}`);
        if (errorElement) {
          errorElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
      return false;
    }
    return true;
  };

  const handleNext = () => {
    if (validateStep()) {
      if (currentStepIndex < template.steps.length - 1) {
        setCurrentStepIndex(prev => prev + 1);
        window.scrollTo(0, 0);
      } else {
        submitForm();
      }
    }
  };

  const handleBack = () => {
    if (currentStepIndex > 0) {
      setCurrentStepIndex(prev => prev - 1);
    }
  };

  const submitForm = async () => {
    try {
      setLoading(true);
      // Extract common fields from dynamic data for top-level schema mapping
      const imagesArray = formData.photos || formData.images || formData.propertyImages || [];
      const coverImg = imagesArray.length > 0 ? imagesArray[0] : '';
      const otherImages = imagesArray.length > 1 ? imagesArray.slice(1) : [];

      const descriptionText = formData.description || formData.details || formData.propertyDescription || '';

      // Fallback price logic for cards
      const rentAmt = formData.monthlyRent || formData.rentAmount || formData.rent;
      const buyAmt = formData.expectedPrice || formData.price || formData.totalPrice;
      const parsedPrice = selectedTxn === 'rent' ? rentAmt : buyAmt;

      const payload = {
        propertyName: formData.propertyName || `${selectedCat} ${selectedPropType} for ${selectedTxn}`,
        transactionType: selectedTxn,
        propertyCategory: selectedCat,
        propertyType: selectedPropType,
        dynamicCategory: template?._id,
        dynamicData: formData,
        address: {
          country: formData.country || 'India',
          state: formData.state || '',
          district: formData.district || '',
          city: formData.city || '',
          area: formData.locality || '',
          fullAddress: formData.houseNumber || '',
          pincode: formData.pincode || ''
        },
        coverImage: coverImg,
        propertyImages: imagesArray,
        description: descriptionText,
        status: 'approved',
        isLive: true,
        isAddedByAdmin: true
      };

      // Add appropriate details block based on transaction type for legacy fallback (so cards work seamlessly)
      if (selectedTxn === 'rent') {
        payload.rentDetails = {
          monthlyRent: Number(parsedPrice) || 0
        };
      } else if (selectedTxn === 'buy' || selectedTxn === 'sale') {
        if (selectedCat === 'Plot / Land') {
          payload.plotDetails = {
            expectedPrice: Number(parsedPrice) || 0
          };
        } else {
          payload.buyDetails = {
            expectedPrice: Number(parsedPrice) || 0
          };
        }
      }

      if (selectedCreator) {
        payload.userId = selectedCreator;
      }

      if (isBuilderProject) {
        payload.builderProjectDetails = {
          possessionStatus: formData.bpd_possessionStatus || 'Ongoing',
          possessionYear: Number(formData.bpd_possessionYear) || null,
          ratings: {
            constructionQuality: Number(formData.bpd_constructionQuality) || 0,
            aiSummary: formData.bpd_aiSummary || ''
          },
          priceHistory: {
            currentPricePerSqft: Number(formData.bpd_currentPricePerSqft) || 0,
            appreciationLast3Years: Number(formData.bpd_appreciationLast3Years) || 0
          }
        };
      }

      let res;
      if (isBuilderProject) {
        if (isEditing) {
          res = await adminService.updateProject(existingProperty._id, payload);
        } else {
          res = await adminService.createProject(payload);
        }
      } else {
        if (isEditing) {
          res = await adminService.updateProperty(existingProperty._id, payload);
        } else {
          res = await adminService.createProperty(payload);
        }
      }

      if (res.success) {
        sessionStorage.removeItem('adminPropDraft');
        sessionStorage.removeItem('adminPropTxn');
        sessionStorage.removeItem('adminPropCat');
        sessionStorage.removeItem('adminPropType');
        sessionStorage.removeItem('adminPropCreator');
        sessionStorage.removeItem('adminPropStep');
        sessionStorage.removeItem('adminPropIsBuilder');
        toast.success(isEditing ? 'Saved successfully!' : 'Published successfully!');
        navigate(isBuilderProject ? `${basePath}/projects` : `${basePath}/properties`);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || err.response?.data?.error || 'Publishing failed');
    } finally {
      setLoading(false);
    }
  };

  // Dynamic input renders
  const renderField = (field) => {
    // Skip rendering unit fields as standalone because they are attached to their parent number fields
    if (Object.values(unitFieldMapping).includes(field.name)) {
      return null;
    }

    const currentStep = template.steps[currentStepIndex];
    const isLocationStep = currentStep?.title?.toLowerCase().includes('location');
    if (isLocationStep && ['country', 'state', 'district', 'city', 'locality', 'housenumber', 'pincode'].includes(field.name.toLowerCase())) {
      return null;
    }

    if (field.dependsOn?.field) {
      if (formData[field.dependsOn.field] !== field.dependsOn.value) {
        return null;
      }
    }

    const unitFieldName = unitFieldMapping[field.name];
    const unitField = unitFieldName ? currentStep.fields.find(f => f.name === unitFieldName) : null;

    if (unitField) {
      return (
        <div key={field.name} id={`field-${field.name}`} className="mb-6">
          <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
            {field.label} {field.required && <span className="text-red-500">*</span>}
          </label>
          <div className="flex rounded-xl overflow-hidden border border-slate-200 bg-white focus-within:border-slate-800 transition-all">
            <input
              type="number"
              value={formData[field.name] || ''}
              onKeyDown={(e) => {
                if (e.key === '-' || e.key === '+' || e.key === 'e') e.preventDefault();
              }}
              onChange={(e) => {
                let val = e.target.value;
                val = val.replace(/[^0-9.]/g, '');
                const parts = val.split('.');
                if (parts.length > 2) {
                  val = parts[0] + '.' + parts.slice(1).join('');
                }
                handleChange(field.name, val);
              }}
              placeholder={field.placeholder || ''}
              className="flex-1 px-4 py-3 bg-transparent text-sm font-semibold outline-none border-none"
            />
            <div className="border-l border-slate-200 bg-slate-50 flex items-center px-3">
              <select
                value={formData[unitFieldName] || unitField.options?.[0] || ''}
                onChange={(e) => handleChange(unitFieldName, e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-500 outline-none border-none pr-4 cursor-pointer"
              >
                {unitField.options?.map(opt => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
          </div>
          {errors[field.name] && <p className="text-red-500 text-xs mt-1 ml-1">{errors[field.name]}</p>}
        </div>
      );
    }

    switch (field.type) {
      case 'text':
      case 'number':
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            {(() => {
              const isPhoneField = ['contactNumber', 'phone', 'mobile', 'mobileNumber', 'phoneNumber'].includes(field.name);
              if (isPhoneField) {
                return (
                  <div className={`flex items-center px-4 py-3 bg-slate-50 border rounded-xl focus-within:bg-white focus-within:border-slate-800 transition-all ${
                    errors[field.name] ? 'border-red-500' : 'border-transparent'
                  }`}>
                    <span className="text-sm font-bold text-slate-500 mr-2">+91</span>
                    <input
                      type="tel"
                      maxLength={10}
                      value={formData[field.name] || ''}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, ''); // only digits
                        handleChange(field.name, val);
                      }}
                      placeholder={field.placeholder || 'e.g. 9876543210'}
                      className="w-full bg-transparent text-sm font-bold outline-none border-none p-0"
                    />
                  </div>
                );
              }
              return (
                <input
                  type={field.type}
                  value={formData[field.name] || ''}
                  onKeyDown={(e) => {
                    if (field.type === 'number' && (e.key === '-' || e.key === '+' || e.key === 'e')) {
                      e.preventDefault();
                    }
                  }}
                  onChange={(e) => {
                    let val = e.target.value;
                    if (field.type === 'number') {
                      val = val.replace(/[^0-9.]/g, '');
                      const parts = val.split('.');
                      if (parts.length > 2) {
                        val = parts[0] + '.' + parts.slice(1).join('');
                      }
                    }
                    handleChange(field.name, val);
                  }}
                  placeholder={field.placeholder || ''}
                  className="w-full px-4 py-3 bg-slate-50 border border-transparent rounded-xl text-sm font-bold focus:bg-white focus:border-slate-800 outline-none transition-all"
                />
              );
            })()}
            {errors[field.name] && <p className="text-red-500 text-xs mt-1 ml-1 font-semibold">{errors[field.name]}</p>}
          </div>
        );

      case 'pill':
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            <div className="flex flex-wrap gap-2">
              {field.options?.map(opt => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => handleChange(field.name, opt)}
                  className={`px-4 py-2 rounded-full text-xs font-bold border transition-all ${
                    formData[field.name] === opt
                      ? 'bg-blue-50 text-blue-600 border-blue-600 shadow-sm'
                      : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
            {errors[field.name] && <p className="text-red-500 text-xs mt-2 ml-1">{errors[field.name]}</p>}
          </div>
        );

      case 'multiselect_pill':
        const selectedPills = Array.isArray(formData[field.name]) ? formData[field.name] : [];
        const baseOptions = field.options || [];
        const customPills = selectedPills.filter(p => !baseOptions.includes(p));
        const allPills = [...baseOptions, ...customPills];

        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            <div className="flex flex-wrap gap-2">
              {allPills.map(opt => {
                const isSelected = selectedPills.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      let next;
                      const isNoneOpt = ['not available', 'none', 'no washroom', 'no parking'].includes(opt.toLowerCase());
                      
                      if (isNoneOpt) {
                        next = isSelected ? [] : [opt];
                      } else {
                        const filtered = selectedPills.filter(o => 
                          !['not available', 'none', 'no washroom', 'no parking'].includes(o.toLowerCase())
                        );
                        next = isSelected 
                          ? filtered.filter(o => o !== opt) 
                          : [...filtered, opt];
                      }
                      handleChange(field.name, next);
                    }}
                    className={`px-4 py-2 rounded-full text-[13px] font-bold transition-all border whitespace-nowrap flex-shrink-0 flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-blue-50 text-blue-600 border-blue-500 shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <span className="text-sm leading-none">{isSelected ? '✓' : '+'}</span>
                    <span>{opt}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex gap-2">
              <input
                type="text"
                placeholder={`Add custom ${field.label.toLowerCase()}...`}
                id={`admin-custom-input-${field.name}`}
                className="bg-white border border-slate-200 rounded-xl px-4 py-2 text-[13px] outline-none focus:border-blue-500 w-full md:w-64 font-bold"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const val = e.target.value.trim();
                    if (val && !selectedPills.includes(val)) {
                      handleChange(field.name, [...selectedPills, val]);
                    }
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  const inputEl = document.getElementById(`admin-custom-input-${field.name}`);
                  const val = inputEl?.value?.trim();
                  if (val && !selectedPills.includes(val)) {
                    handleChange(field.name, [...selectedPills, val]);
                  }
                  if (inputEl) inputEl.value = '';
                }}
                className="px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-600 text-[13px] font-bold rounded-xl transition-colors shrink-0"
              >
                Add
              </button>
            </div>
            {errors[field.name] && <p className="text-red-500 text-xs mt-2 ml-1">{errors[field.name]}</p>}
          </div>
        );

      case 'dropdown':
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            <select
              value={formData[field.name] || ''}
              onChange={(e) => handleChange(field.name, e.target.value)}
              className="w-full px-4 py-3 bg-slate-50 border border-transparent rounded-xl text-sm font-bold focus:bg-white focus:border-slate-800 outline-none transition-all appearance-none cursor-pointer"
            >
              <option value="">Select Option</option>
              {field.options?.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>
        );

      case 'date':
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            <input
              type="date"
              value={formData[field.name] || ''}
              onChange={(e) => handleChange(field.name, e.target.value)}
              className="w-full px-4 py-3 bg-slate-50 border border-transparent rounded-xl text-sm font-bold focus:bg-white focus:border-slate-800 outline-none transition-all"
            />
            {errors[field.name] && <p className="text-red-500 text-xs mt-1 ml-1">{errors[field.name]}</p>}
          </div>
        );

      case 'textarea':
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            <textarea
              value={formData[field.name] || ''}
              onChange={(e) => handleChange(field.name, e.target.value)}
              placeholder={field.placeholder || ''}
              rows={4}
              className="w-full px-4 py-3 bg-slate-50 border border-transparent rounded-xl text-sm font-bold focus:bg-white focus:border-slate-800 outline-none transition-all resize-none"
            />
            {errors[field.name] && <p className="text-red-500 text-xs mt-1 ml-1">{errors[field.name]}</p>}
          </div>
        );

      case 'checkbox_group':
        const selectedOptions = Array.isArray(formData[field.name]) ? formData[field.name] : [];
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {Array.from(new Set([...(field.options || []), ...(selectedOptions.filter(o => !(field.options || []).includes(o)))])).map(opt => {
                const isChecked = selectedOptions.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      const next = isChecked 
                        ? selectedOptions.filter(o => o !== opt) 
                        : [...selectedOptions, opt];
                      handleChange(field.name, next);
                    }}
                    className={`flex items-center gap-2 p-3 rounded-xl border text-xs font-bold text-left transition-all ${
                      isChecked
                        ? 'bg-blue-50 border-blue-500 text-blue-600'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <span className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${isChecked ? 'bg-blue-500 border-blue-500 text-white' : 'border-slate-300'}`}>
                      {isChecked && <Check size={10} strokeWidth={3} />}
                    </span>
                    {opt}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex gap-2">
              <input
                type="text"
                placeholder={`Add custom ${field.label.toLowerCase()}...`}
                id={`admin-cbx-${field.name}`}
                className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-xs font-bold outline-none focus:border-slate-800 focus:bg-white w-full md:w-64"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const val = e.target.value.trim();
                    if (val && !selectedOptions.includes(val)) {
                      handleChange(field.name, [...selectedOptions, val]);
                    }
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  const inputEl = document.getElementById(`admin-cbx-${field.name}`);
                  const val = inputEl?.value?.trim();
                  if (val && !selectedOptions.includes(val)) {
                    handleChange(field.name, [...selectedOptions, val]);
                  }
                  if (inputEl) inputEl.value = '';
                }}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold rounded-xl transition-colors shrink-0"
              >
                Add
              </button>
            </div>
          </div>
        );

      case 'file':
        const images = Array.isArray(formData[field.name]) ? formData[field.name] : [];
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
              {field.label} {field.required && <span className="text-red-500">*</span>}
            </label>
            <div className="relative group border-2 border-dashed border-slate-200 rounded-xl p-8 text-center bg-slate-50 hover:bg-white hover:border-slate-800 transition-all cursor-pointer">
              <div className="flex flex-col items-center justify-center space-y-2">
                <Plus size={24} className="text-slate-400" />
                <span className="text-xs font-bold text-slate-600">Click to upload photos</span>
                <span className="text-[10px] text-slate-400">JPG, PNG, max 5MB</span>
              </div>
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={async (e) => {
                  const files = Array.from(e.target.files);
                  if (files.length === 0) return;
                  const uploadToast = toast.loading('Uploading images...');
                  try {
                    const fd = new FormData();
                    files.forEach(f => fd.append('images', f));
                    const res = await hotelService.uploadImages(fd);
                    if (res?.urls) {
                      handleChange(field.name, [...images, ...res.urls]);
                      toast.success('Uploaded successfully!', { id: uploadToast });
                    }
                  } catch (err) {
                    toast.error('Upload failed', { id: uploadToast });
                  }
                }}
                className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
              />
            </div>

            {images.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-4">
                {images.map((url, idx) => (
                  <div key={idx} className="w-20 h-20 rounded-lg overflow-hidden border border-slate-200 relative group">
                    <img src={url} alt="property" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => {
                        const next = images.filter((_, i) => i !== idx);
                        handleChange(field.name, next);
                      }}
                      className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity text-xs leading-none"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );

      case 'nearby_places':
        const NearbyPlacesField = () => {
          const places = Array.isArray(formData[field.name]) ? formData[field.name] : [];
          const [name, setName] = React.useState('');
          const [customType, setCustomType] = React.useState('');
          const [distance, setDistance] = React.useState('');

          const handleAdd = () => {
            const distNum = Number(distance);
            if (!name.trim() || !customType.trim() || !distNum) {
              toast.error('Please enter name, category and distance');
              return;
            }
            const newPlace = { name: name.trim(), type: customType.trim(), distanceKm: distNum };
            handleChange(field.name, [...places, newPlace]);
            setName('');
            setCustomType('');
            setDistance('');
          };

          return (
            <div key={field.name} id={`field-${field.name}`} className="mb-6 border border-slate-200 bg-slate-50 p-4 rounded-xl">
              <label className="block text-xs font-bold text-slate-500 uppercase mb-3 ml-1">
                {field.label} {field.required && <span className="text-red-500">*</span>}
              </label>
              
              {places.length > 0 && (
                <div className="space-y-2 mb-4">
                  {places.map((place, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-white px-3 py-2 rounded-xl border border-slate-200 shadow-sm text-[12px] font-bold text-slate-700">
                      <div>
                        <span>{place.name}</span>
                        <span className="text-slate-300 mx-2">|</span>
                        <span className="text-slate-500 capitalize">{place.type}</span>
                        <span className="text-slate-300 mx-2">|</span>
                        <span className="text-blue-600">{place.distanceKm} km</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = places.filter((_, i) => i !== idx);
                          handleChange(field.name, next);
                        }}
                        className="text-red-500 hover:text-red-600 font-black text-sm px-2"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
              
              <div className="flex flex-col md:flex-row gap-2">
                <input
                  type="text"
                  placeholder="Place name (e.g. Apollo)"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-[12px] font-bold outline-none focus:border-blue-500 flex-1 min-w-0"
                />
                
                <input
                  type="text"
                  placeholder="Category (e.g. Hospital)"
                  value={customType}
                  onChange={(e) => setCustomType(e.target.value)}
                  className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-[12px] font-bold outline-none focus:border-blue-500 flex-1 min-w-0"
                />

                <div className="flex gap-2">
                  <input
                    type="number"
                    placeholder="Distance (km)"
                    value={distance}
                    onChange={(e) => setDistance(e.target.value)}
                    className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-[12px] font-bold outline-none w-28 shrink-0"
                  />
                  <button
                    type="button"
                    onClick={handleAdd}
                    className="bg-slate-800 hover:bg-slate-900 text-white px-4 py-2.5 rounded-xl text-[12px] font-bold transition-all shadow-sm shrink-0"
                  >
                    Add
                  </button>
                </div>
              </div>
              {errors[field.name] && <p className="text-red-500 text-xs mt-2 ml-1">{errors[field.name]}</p>}
            </div>
          );
        };
        return <NearbyPlacesField key={field.name} />;

      case 'repeater':
        const repeaterItems = Array.isArray(formData[field.name]) ? formData[field.name] : [];
        return (
          <div key={field.name} id={`field-${field.name}`} className="mb-6 p-5 bg-slate-50 border border-slate-200 rounded-2xl">
            <div className="flex items-center justify-between mb-4">
              <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">
                {field.label} {field.required && <span className="text-red-500">*</span>}
              </label>
            </div>
            
            <div className="space-y-4">
              {repeaterItems.map((item, index) => (
                <div key={index} className="p-4 bg-white border border-slate-200 rounded-xl relative shadow-sm">
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...repeaterItems];
                      next.splice(index, 1);
                      handleChange(field.name, next);
                    }}
                    className="absolute top-2 right-2 w-6 h-6 flex items-center justify-center bg-red-50 hover:bg-red-100 text-red-500 rounded-full transition-colors font-bold z-10"
                  >
                    ×
                  </button>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
                    {field.subFields?.map(subF => {
                      // Add dependency check
                      let isSubVisible = true;
                      if (subF.dependsOn?.field) {
                        isSubVisible = item[subF.dependsOn.field] === subF.dependsOn.value;
                      }
                      if (!isSubVisible) return null;

                      if (subF.type === 'file') {
                         return (
                           <div key={subF.name} className="flex flex-col">
                             <label className="text-[12px] font-semibold text-slate-600 mb-1">
                               {subF.label} {subF.required && <span className="text-red-500">*</span>}
                             </label>
                             <div className="flex flex-col gap-2 items-start w-full">
                               <input type="text" placeholder="Image URL..." 
                                 className="border rounded-lg px-3 py-2 text-[13px] w-full outline-none focus:border-blue-500"
                                 value={item[subF.name] || ''}
                                 onChange={(e) => {
                                    const next = [...repeaterItems];
                                    next[index] = { ...next[index], [subF.name]: e.target.value };
                                    handleChange(field.name, next);
                                 }}
                               />
                               <label className="bg-slate-100 hover:bg-slate-200 px-4 py-2 rounded-lg text-[12px] font-bold cursor-pointer transition-colors w-fit">
                                 Upload Image
                                 <input type="file" className="hidden" accept="image/*" onChange={async (e) => {
                                    const file = e.target.files[0];
                                    if (!file) return;
                                    const fd = new FormData();
                                    fd.append('images', file);
                                    const toastId = toast.loading('Uploading...');
                                    try {
                                      const res = await hotelService.uploadImages(fd);
                                      if (res?.urls?.[0]) {
                                        const next = [...repeaterItems];
                                        next[index] = { ...next[index], [subF.name]: res.urls[0] };
                                        handleChange(field.name, next);
                                        toast.success('Uploaded', { id: toastId });
                                      }
                                    } catch (err) {
                                      toast.error('Upload failed', { id: toastId });
                                    }
                                 }} />
                               </label>
                             </div>
                             {item[subF.name] && <img src={item[subF.name]} alt="preview" className="h-12 w-auto mt-2 rounded border" />}
                             {errors[`${field.name}_${index}_${subF.name}`] && <p className="text-red-500 text-[10px] mt-2 font-semibold">{errors[`${field.name}_${index}_${subF.name}`]}</p>}
                           </div>
                         );
                      }

                      if (subF.type === 'pill') {
                        return (
                          <div key={subF.name} className="flex flex-col col-span-1 md:col-span-2">
                            <label className="text-[12px] font-semibold text-slate-600 mb-2">
                              {subF.label} {subF.required && <span className="text-red-500">*</span>}
                            </label>
                            <div className="flex flex-wrap gap-2">
                              {subF.options?.map(opt => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => {
                                    const next = [...repeaterItems];
                                    next[index] = { ...next[index], [subF.name]: opt };
                                    handleChange(field.name, next);
                                  }}
                                  className={`px-4 py-2 text-[12px] font-medium rounded-full border transition-all ${
                                    item[subF.name] === opt 
                                      ? 'bg-blue-600 text-white border-blue-600 shadow-md' 
                                      : 'bg-white text-slate-600 border-slate-200 hover:border-blue-400 hover:bg-blue-50'
                                  }`}
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                            {errors[`${field.name}_${index}_${subF.name}`] && <p className="text-red-500 text-[10px] mt-1 font-semibold">{errors[`${field.name}_${index}_${subF.name}`]}</p>}
                          </div>
                        );
                      }
                      
                      if (subF.type === 'dropdown') {
                        return (
                          <div key={subF.name} className="flex flex-col">
                            <label className="text-[12px] font-semibold text-slate-600 mb-1">
                              {subF.label} {subF.required && <span className="text-red-500">*</span>}
                            </label>
                            <select
                              value={item[subF.name] || ''}
                              onChange={(e) => {
                                const next = [...repeaterItems];
                                next[index] = { ...next[index], [subF.name]: e.target.value };
                                handleChange(field.name, next);
                              }}
                              className="border rounded-lg px-3 py-2 text-[13px] w-full outline-none focus:border-blue-500 bg-white"
                            >
                              <option value="">Select an option</option>
                              {subF.options?.map(opt => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                            {errors[`${field.name}_${index}_${subF.name}`] && <p className="text-red-500 text-[10px] mt-1 font-semibold">{errors[`${field.name}_${index}_${subF.name}`]}</p>}
                          </div>
                        );
                      }

                      if (subF.type === 'repeater') return null; // Prevent deep nesting issues if we don't handle it yet

                      return (
                        <div key={subF.name} className="flex flex-col">
                          <label className="text-[12px] font-semibold text-slate-600 mb-1">
                            {subF.label} {subF.required && <span className="text-red-500">*</span>}
                          </label>
                          <input 
                            type={subF.type === 'number' ? 'number' : 'text'}
                            className="border rounded-lg px-3 py-2 text-[13px] w-full outline-none focus:border-blue-500"
                            placeholder={subF.placeholder || ''}
                            value={item[subF.name] || ''}
                            onKeyDown={(e) => {
                              if (subF.type === 'number' && (e.key === '-' || e.key === '+' || e.key === 'e')) {
                                e.preventDefault();
                              }
                            }}
                            onChange={(e) => {
                              let val = e.target.value;
                              if (subF.type === 'number') {
                                val = val.replace(/[^0-9.]/g, '');
                                const parts = val.split('.');
                                if (parts.length > 2) {
                                  val = parts[0] + '.' + parts.slice(1).join('');
                                }
                              }
                              const next = [...repeaterItems];
                              next[index] = { ...next[index], [subF.name]: val };
                              handleChange(field.name, next);
                            }}
                          />
                          {errors[`${field.name}_${index}_${subF.name}`] && <p className="text-red-500 text-[10px] mt-1 font-semibold">{errors[`${field.name}_${index}_${subF.name}`]}</p>}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
            
            <button
              type="button"
              onClick={() => {
                const newItem = {};
                handleChange(field.name, [...repeaterItems, newItem]);
              }}
              className="mt-4 px-4 py-2.5 bg-blue-50 text-blue-600 font-bold text-[13px] rounded-xl hover:bg-blue-100 transition-colors flex items-center gap-2"
            >
              <span>+ Add {field.label} Item</span>
            </button>
            {errors[field.name] && <p className="text-red-500 text-xs mt-2">{errors[field.name]}</p>}
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-20 font-sans">
      
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <button 
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-slate-500 hover:text-slate-900 transition-colors font-bold text-xs uppercase"
        >
          <ChevronLeft size={16} /> Back
        </button>
        <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight flex items-center gap-2">
          <Layers className="text-[#004F4D]" size={24} />
          {isEditing 
            ? (isBuilderProject ? 'Edit Project (Admin)' : 'Edit Property (Admin)') 
            : (isBuilderProject ? 'Publish Project (Admin)' : 'Publish Property (Admin)')}
        </h2>
      </div>

      {/* Grid selector for category combination */}
      <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-50 pb-3">
          <h3 className="text-sm font-black text-slate-800 uppercase flex items-center gap-2">
            <Layers size={16} className="text-[#004F4D]" /> Select Property Category
          </h3>
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold text-slate-500 uppercase">Listing Type:</span>
            <div className="flex bg-slate-100 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => handleTypeChange(false)}
                className={`px-4 py-1.5 rounded-md text-xs font-bold transition-all ${
                  !isBuilderProject ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                } ${(isEditing || currentStepIndex > 0) ? 'opacity-50 cursor-not-allowed' : ''}`}
                disabled={isEditing || currentStepIndex > 0}
              >
                Standard Property
              </button>
              <button
                type="button"
                onClick={() => handleTypeChange(true)}
                className={`px-4 py-1.5 rounded-md text-xs font-bold transition-all ${
                  isBuilderProject ? 'bg-white text-amber-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                } ${(isEditing || currentStepIndex > 0) ? 'opacity-50 cursor-not-allowed' : ''}`}
                disabled={isEditing || currentStepIndex > 0}
              >
                Builder Project
              </button>
            </div>
          </div>
        </div>
        
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          
          {/* Level 1 selector */}
          <div className="space-y-1 relative">
            <div className="flex items-center justify-between">
              <label className="block text-[10px] font-bold text-slate-400 uppercase">Level 1 Category</label>
              {!isEditing && currentStepIndex > 0 && (
                <button
                  type="button"
                  onClick={handleResetSelection}
                  className="text-[9px] font-bold text-red-500 uppercase hover:underline"
                >
                  Reset Selection
                </button>
              )}
            </div>
            <select
              value={selectedTxn}
              onChange={(e) => {
                setSelectedTxn(e.target.value);
                setSelectedCat('');
                setSelectedPropType('');
              }}
              disabled={isEditing || currentStepIndex > 0}
              className={`w-full p-3 bg-slate-50 border-none rounded-xl text-sm font-bold focus:bg-white focus:ring-1 focus:ring-slate-800 outline-none transition-all ${(isEditing || currentStepIndex > 0) ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
              <option value="">Select Category</option>
              {configs.map(c => <option key={c.transactionType} value={c.transactionType}>{c.transactionType}</option>)}
            </select>
          </div>

          {/* Level 2 selector */}
          {selectedTxn && (
            <div className="space-y-1">
              <label className="block text-[10px] font-bold text-slate-400 uppercase">Level 2 Sub-category</label>
              <select
                value={selectedCat}
                onChange={(e) => {
                  setSelectedCat(e.target.value);
                  setSelectedPropType('');
                }}
                disabled={isEditing || currentStepIndex > 0}
                className={`w-full p-3 bg-slate-50 border-none rounded-xl text-sm font-bold focus:bg-white focus:ring-1 focus:ring-slate-800 outline-none transition-all ${(isEditing || currentStepIndex > 0) ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <option value="">Select Sub-category</option>
                {getCategories().map(c => <option key={c.category} value={c.category}>{c.category}</option>)}
              </select>
            </div>
          )}

          {/* Level 3 selector */}
          {selectedCat && (
            <div className="space-y-1">
              <label className="block text-[10px] font-bold text-slate-400 uppercase">Level 3 Property Type</label>
              <select
                value={selectedPropType}
                onChange={(e) => setSelectedPropType(e.target.value)}
                disabled={isEditing || currentStepIndex > 0}
                className={`w-full p-3 bg-slate-50 border-none rounded-xl text-sm font-bold focus:bg-white focus:ring-1 focus:ring-slate-800 outline-none transition-all ${(isEditing || currentStepIndex > 0) ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <option value="">Select Property Type</option>
                {getPropTypes().map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          )}

          {/* Creator Dropdown / Search */}
          {selectedPropType && (
            <div className="space-y-1 relative">
            <label className="block text-[10px] font-bold text-slate-400 uppercase">Associate {isBuilderProject ? 'Builder' : 'Owner/Broker'} *</label>
            <input
              list="creators-list"
              value={creatorSearch}
              onChange={(e) => {
                const val = e.target.value;
                setCreatorSearch(val);
                const found = creators.find(c => {
                   const cName = isBuilderProject ? (c.builderProfile?.companyName || c.name) : c.name;
                   return cName === val;
                });
                setSelectedCreator(found ? found._id : '');
              }}
              disabled={isEditing || currentStepIndex > 0}
              placeholder={`Search & Select ${isBuilderProject ? 'Builder' : 'Creator'}...`}
              className={`w-full p-3 bg-slate-50 border-none rounded-xl text-sm font-bold focus:bg-white focus:ring-1 focus:ring-slate-800 outline-none transition-all ${(isEditing || currentStepIndex > 0) ? 'opacity-60 cursor-not-allowed' : ''} ${(!selectedCreator && creatorSearch) ? 'ring-1 ring-red-500' : ''}`}
            />
            <datalist id="creators-list">
              {creators.map(c => {
                 const cName = isBuilderProject ? (c.builderProfile?.companyName || c.name) : c.name;
                 return <option key={c._id} value={cName} />;
              })}
            </datalist>
            {!selectedCreator && creatorSearch && (
               <p className="text-red-500 text-[10px] mt-1">Please select an existing user from the list.</p>
            )}
            <p className="text-[10px] text-slate-500 mt-1 leading-tight">
              * Required. Must be a registered {isBuilderProject ? 'Builder' : 'Owner or Broker'}.
            </p>
          </div>
          )}

        </div>
      </div>

      {/* Main Dynamic Wizard Form */}
      {template && selectedCreator ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
          
          {/* Main Form Fields Column */}
          <div className="md:col-span-2 space-y-6">
            <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm space-y-6">
              
              <div className="flex items-center justify-between border-b pb-4">
                <div>
                  <span className="text-[10px] font-bold text-blue-600 uppercase tracking-widest">
                    Step {currentStepIndex + 1} of {template.steps.length}
                  </span>
                  <h3 className="text-lg font-bold text-slate-800">{template.steps[currentStepIndex].title}</h3>
                </div>
                <div className="flex items-center gap-1.5">
                  {template.steps.map((step, idx) => (
                    <div 
                      key={idx} 
                      className={`w-2 h-2 rounded-full ${idx === currentStepIndex ? 'bg-blue-600' : 'bg-slate-200'}`} 
                    />
                  ))}
                </div>
              </div>

              {/* Special layout for location details step */}
              {template.steps[currentStepIndex].title?.toLowerCase().includes('location') && (
                <div className="space-y-4">
                  <LocationSelector
                    value={{
                      country: formData.country || 'India',
                      state: formData.state || '',
                      district: formData.district || '',
                      city: formData.city || ''
                    }}
                    onChange={({ country, state, district, city }) => {
                      setFormData(prev => ({
                        ...prev,
                        country,
                        state,
                        district,
                        city
                      }));
                      setErrors(prev => {
                        const updated = { ...prev };
                        delete updated.country;
                        delete updated.state;
                        delete updated.district;
                        delete updated.city;
                        return updated;
                      });
                    }}
                    required
                    errors={errors}
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">Area / Locality</label>
                      <input
                        type="text"
                        value={formData.locality || ''}
                        onChange={(e) => handleChange('locality', e.target.value)}
                        placeholder="e.g. Indiranagar"
                        className={`w-full px-4 py-3 bg-slate-50 border rounded-xl text-sm font-bold focus:bg-white focus:border-slate-800 outline-none transition-all ${errors.locality ? 'border-red-300' : 'border-transparent'}`}
                      />
                      {errors.locality && <p className="text-red-500 text-[10px] mt-1 ml-1">{errors.locality}</p>}
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">Pincode</label>
                      <input
                        type="text"
                        value={formData.pincode || ''}
                        onChange={(e) => handleChange('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="e.g. 560038"
                        className={`w-full px-4 py-3 bg-slate-50 border rounded-xl text-sm font-bold focus:bg-white focus:border-slate-800 outline-none transition-all ${errors.pincode ? 'border-red-300' : 'border-transparent'}`}
                      />
                      {errors.pincode && <p className="text-red-500 text-[10px] mt-1 ml-1">{errors.pincode}</p>}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-2 ml-1">House No. / Building / Street Address</label>
                    <input
                      type="text"
                      value={formData.houseNumber || ''}
                      onChange={(e) => handleChange('houseNumber', e.target.value)}
                      placeholder="e.g. Flat 402, Royal Apartments, 12th Main"
                      className={`w-full px-4 py-3 bg-slate-50 border rounded-xl text-sm font-bold focus:bg-white focus:border-slate-800 outline-none transition-all ${errors.houseNumber ? 'border-red-300' : 'border-transparent'}`}
                    />
                    {errors.houseNumber && <p className="text-red-500 text-[10px] mt-1 ml-1">{errors.houseNumber}</p>}
                  </div>
                </div>
              )}

              {/* Builder Logo */}
              {currentStepIndex === 0 && isBuilderProject && (
                <div id="field-logo" className="mb-6 p-5 border-2 border-dashed border-slate-200 bg-slate-50 rounded-2xl">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1 ml-1">
                    Project Logo <span className="text-red-500">*</span>
                  </label>
                  <p className="text-[11px] text-slate-400 mb-4 ml-1">
                    Upload a logo to display on the project card listings.
                  </p>
                  
                  {formData.logo ? (
                    <div className="relative w-32 h-32 rounded-xl overflow-hidden border-2 border-slate-200 group">
                      <img src={formData.logo} alt="Project Logo" className="w-full h-full object-contain bg-white" />
                      <button
                        type="button"
                        onClick={() => handleChange('logo', '')}
                        className="absolute inset-0 bg-black/50 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity font-bold text-sm"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div className={`relative w-full h-32 rounded-xl border-2 border-dashed flex flex-col items-center justify-center transition-all ${
                      errors.logo ? 'border-red-400 bg-red-50' : 'border-slate-300 bg-white hover:border-slate-400 cursor-pointer'
                    }`}>
                      <div className="text-slate-400 mb-2">
                        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4"></path></svg>
                      </div>
                      <p className="text-[12px] text-slate-500 font-bold">Click to upload logo</p>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={async (e) => {
                          const file = e.target.files[0];
                          if (file) {
                            const uploadToastId = toast.loading('Uploading logo...');
                            try {
                              const fd = new FormData();
                              fd.append('images', file);
                              const res = await hotelService.uploadImages(fd);
                              if (res?.urls && res.urls.length > 0) {
                                handleChange('logo', res.urls[0]);
                                toast.success('Logo uploaded successfully!', { id: uploadToastId });
                              }
                            } catch (err) {
                              toast.error('Upload failed', { id: uploadToastId });
                            }
                          }
                        }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                    </div>
                  )}
                  {errors.logo && <p className="text-red-500 text-[10px] mt-2 ml-1">{errors.logo}</p>}
                </div>
              )}

              {/* Step fields */}
              <div>
                {template.steps[currentStepIndex].fields
                  .sort((a,b) => a.order - b.order)
                  .filter(field => {
                    const isLocationField = template.steps[currentStepIndex]?.title?.toLowerCase().includes('location') && ['city', 'state', 'district', 'country', 'locality', 'fulladdress', 'housenumber', 'pincode'].includes(field.name.toLowerCase());
                    const isUnitField = ['carpetAreaUnit', 'builtUpAreaUnit', 'superAreaUnit', 'areaUnit', 'entranceWidthUnit', 'ceilingHeightUnit'].includes(field.name);
                    const isCustomPricingField = pricingFieldsToFilter.includes(field.name);
                    
                    return !isLocationField && !isUnitField && !isCustomPricingField;
                  })
                  .map(renderField)}
              </div>

            </div>
          </div>

          {/* Action Sidebar */}
          <div className="md:col-span-1 space-y-6">
            <div className="bg-slate-900 p-6 rounded-2xl text-white shadow-xl shadow-slate-950/20 space-y-4">
              <div className="flex items-center justify-between text-white/50 text-[10px] font-bold uppercase tracking-wider border-b border-white/10 pb-3">
                <span>Publishing Flow</span>
                <span className="text-emerald-400">Admin Live Mode</span>
              </div>

              <div className="space-y-2 text-xs font-semibold text-white/70">
                <p>• Automatically marked Approved</p>
                <p>• Made live on search lists</p>
                <p>• Bypasses partner reviews</p>
              </div>

              <div className="pt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={loading}
                  className="w-full py-4 bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] transition-all rounded-xl font-bold uppercase tracking-wider text-xs flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : currentStepIndex === template.steps.length - 1 ? (
                    <>
                      <Save size={16} /> Publish Property
                    </>
                  ) : (
                    <>
                      Next Step <ArrowRight size={14} />
                    </>
                  )}
                </button>

                {currentStepIndex > 0 && (
                  <button
                    type="button"
                    onClick={handleBack}
                    className="w-full py-3 bg-slate-800 hover:bg-slate-700 transition-colors rounded-xl font-bold text-xs uppercase"
                  >
                    Previous Step
                  </button>
                )}
              </div>
            </div>
          </div>

        </div>
      ) : (
        selectedPropType && !selectedCreator ? (
          <div className="bg-white rounded-2xl p-12 text-center border border-dashed border-slate-200 mt-6">
            <h4 className="text-base font-bold text-slate-800">Select {isBuilderProject ? 'Builder' : 'Owner/Broker'}</h4>
            <p className="text-xs text-slate-500 max-w-xs mx-auto mt-1">Please select the creator from the dropdown above to begin filling out the property details.</p>
          </div>
        ) : selectedPropType && !loading ? (
          <div className="bg-white rounded-2xl p-12 text-center border border-dashed border-slate-200 mt-6">
            <Info size={32} className="text-slate-400 mx-auto mb-4 animate-bounce" />
            <h4 className="text-base font-bold text-slate-800">No template configured for this combination.</h4>
            <p className="text-xs text-slate-500 max-w-xs mx-auto mt-1">Configure steps and fields for this type in the Property Form Manager CMS first.</p>
          </div>
        ) : null
      )}

    </div>
  );
};

export default AdminAddProperty;
